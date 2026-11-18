"""Sincronizar el calendario de un curso con el Google Calendar personal de quien
lo pide (sección nueva). Autoservicio: cada quien conecta su propia cuenta y
sincroniza/desincroniza los cursos a los que ya tiene acceso — nunca actúa sobre
la cuenta de Google de otra persona.

Diseño (ver plan aprobado): cada "Sincronizar" reconstruye un calendario
secundario dedicado desde cero (borra el anterior en Google si existe, crea uno
nuevo, inserta todo lo vigente); no hay sincronización automática ante cambios
ni mapeo evento-por-evento — solo bajo demanda.
"""

from __future__ import annotations

import secrets
import uuid
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.deps import CurrentMembership
from app.core.errors import NotFoundError, UnprocessableError
from app.modules.academics import repository as academics_repo
from app.modules.academics import service as academics_service
from app.modules.calendar_sync import google_client
from app.modules.calendar_sync import repository as calendar_sync_repo
from app.modules.calendar_sync.crypto import decrypt_token, encrypt_token
from app.modules.calendar_sync.models import CourseGoogleSync, GoogleCalendarConnection
from app.modules.calendar_sync.schemas import CourseGoogleSyncOut, GoogleCalendarStatusOut
from app.modules.learning import service as learning_service

OAUTH_STATE_TTL_SECONDS = 600
# Margen de seguridad antes de refrescar un access_token por vencer (sección
# nueva): evita una carrera donde el token vence a mitad de una tanda de
# inserts de eventos.
TOKEN_REFRESH_MARGIN_SECONDS = 60


def _require_google_configured(settings: Settings) -> None:
    if not settings.google_client_id or not settings.google_client_secret:
        raise UnprocessableError(
            "La sincronización con Google Calendar todavía no está disponible."
        )


def _safe_return_to(return_to: str | None) -> str:
    """Solo rutas relativas same-origin (sección "seguridad" del plan): nunca un
    esquema (`http://`, `javascript:`) ni `//host` (que el navegador trataría
    como absoluto), que abriría un open-redirect vía el callback de Google."""
    if not return_to or not return_to.startswith("/") or return_to.startswith("//"):
        return "/perfil"
    return return_to


def start_oauth_connect(
    db: Session, settings: Settings, user_id: uuid.UUID, return_to: str | None
) -> str:
    _require_google_configured(settings)
    state = secrets.token_urlsafe(32)
    calendar_sync_repo.create_oauth_state(
        db, state=state, user_id=user_id, return_to=_safe_return_to(return_to)
    )
    db.commit()
    return google_client.build_authorize_url(settings, state)


def complete_oauth_callback(db: Session, settings: Settings, code: str, state: str) -> str:
    """Devuelve el `return_to` al que redirigir al navegador (siempre una ruta
    relativa ya validada por `_safe_return_to` al crear el `state`)."""
    pending = calendar_sync_repo.pop_oauth_state(db, state)
    if pending is None:
        db.commit()
        return "/perfil?google_error=1"
    if datetime.now(UTC) - pending.created_at > timedelta(seconds=OAUTH_STATE_TTL_SECONDS):
        db.commit()
        return "/perfil?google_error=1"

    try:
        token_data = google_client.exchange_code(settings, code)
        email = google_client.get_userinfo_email(token_data["access_token"])
    except UnprocessableError:
        db.commit()
        return "/perfil?google_error=1"

    existing = calendar_sync_repo.get_connection_for_user(db, pending.user_id)
    expires_at = datetime.now(UTC) + timedelta(seconds=token_data.get("expires_in", 3600))
    # Google solo manda refresh_token en el primer consentimiento; si falta aquí
    # (reconexión posterior) se conserva el anterior en vez de perderlo (sección
    # "Flujo OAuth" del plan).
    refresh_token = token_data.get("refresh_token") or (
        decrypt_token(existing.refresh_token, settings.google_token_encryption_key)
        if existing
        else None
    )
    if refresh_token is None:
        db.commit()
        return "/perfil?google_error=1"

    if existing is not None:
        existing.google_email = email
        existing.access_token = encrypt_token(
            token_data["access_token"], settings.google_token_encryption_key
        )
        existing.refresh_token = encrypt_token(refresh_token, settings.google_token_encryption_key)
        existing.token_expires_at = expires_at
        existing.scope = token_data.get("scope", "")
    else:
        db.add(
            GoogleCalendarConnection(
                user_id=pending.user_id,
                google_email=email,
                access_token=encrypt_token(
                    token_data["access_token"], settings.google_token_encryption_key
                ),
                refresh_token=encrypt_token(refresh_token, settings.google_token_encryption_key),
                token_expires_at=expires_at,
                scope=token_data.get("scope", ""),
            )
        )
    db.commit()
    return pending.return_to


def get_connection_status(db: Session, user_id: uuid.UUID) -> GoogleCalendarStatusOut:
    connection = calendar_sync_repo.get_connection_for_user(db, user_id)
    if connection is None:
        return GoogleCalendarStatusOut(connected=False)
    return GoogleCalendarStatusOut(connected=True, google_email=connection.google_email)


def _ensure_valid_access_token(
    db: Session, settings: Settings, connection: GoogleCalendarConnection
) -> str:
    now = datetime.now(UTC)
    if connection.token_expires_at - now > timedelta(seconds=TOKEN_REFRESH_MARGIN_SECONDS):
        return decrypt_token(connection.access_token, settings.google_token_encryption_key)

    refresh_token = decrypt_token(connection.refresh_token, settings.google_token_encryption_key)
    token_data = google_client.refresh_access_token(settings, refresh_token)
    connection.access_token = encrypt_token(
        token_data["access_token"], settings.google_token_encryption_key
    )
    connection.token_expires_at = now + timedelta(seconds=token_data.get("expires_in", 3600))
    db.commit()
    return token_data["access_token"]


def disconnect_google_account(db: Session, settings: Settings, user_id: uuid.UUID) -> None:
    connection = calendar_sync_repo.get_connection_for_user(db, user_id)
    if connection is None:
        return

    access_token = _ensure_valid_access_token(db, settings, connection)
    for sync_row in calendar_sync_repo.list_course_syncs_for_user(db, user_id):
        google_client.delete_calendar(access_token, sync_row.google_calendar_id)
        calendar_sync_repo.delete_course_sync(db, sync_row)

    try:
        key = settings.google_token_encryption_key
        google_client.revoke_token(decrypt_token(connection.refresh_token, key))
    except Exception:  # noqa: BLE001 - best-effort, nunca bloquea la desconexión local
        pass

    db.delete(connection)
    db.commit()


def _require_course_with_access(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, course_id: uuid.UUID
):
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    academics_service.require_course_access(db, current, user_id, course)
    return course


def get_course_sync_status(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, course_id: uuid.UUID
) -> CourseGoogleSyncOut:
    _require_course_with_access(db, current, user_id, course_id)
    connection = calendar_sync_repo.get_connection_for_user(db, user_id)
    if connection is None:
        return CourseGoogleSyncOut(google_connected=False, synced=False)
    sync_row = calendar_sync_repo.get_course_sync(db, user_id, course_id)
    if sync_row is None:
        return CourseGoogleSyncOut(google_connected=True, synced=False)
    return CourseGoogleSyncOut(google_connected=True, synced=True, synced_at=sync_row.synced_at)


def _course_calendar_title(db, current: CurrentMembership, course) -> str:
    if course.name:
        return f"Aula Virtual: {course.name}"
    subject_grade_level = academics_repo.get_subject_grade_level(
        db, current.school_id, course.subject_grade_level_id
    )
    subject = (
        academics_repo.get_subject(db, current.school_id, subject_grade_level.subject_id)
        if subject_grade_level
        else None
    )
    section = academics_repo.get_section(db, current.school_id, course.section_id)
    subject_name = subject.name if subject else "Curso"
    section_name = section.name if section else ""
    return f"Aula Virtual: {subject_name} – Sección {section_name}".rstrip(" –")


def _first_occurrence_on_or_after(start: date, weekday: int) -> date:
    delta = (weekday - (start.weekday())) % 7
    return start + timedelta(days=delta)


def _event_for_assignment(assignment, tz: ZoneInfo) -> dict:
    local_start = assignment.due_at.astimezone(tz).replace(tzinfo=None)
    local_end = local_start + timedelta(minutes=30)
    return {
        "summary": f"Entrega: {assignment.title}",
        "start": {"dateTime": local_start.isoformat(), "timeZone": str(tz)},
        "end": {"dateTime": local_end.isoformat(), "timeZone": str(tz)},
    }


def _event_for_calendar_event(event) -> dict:
    if event.event_time is None:
        end_date = event.event_date + timedelta(days=1)
        return {
            "summary": event.title,
            "description": event.description or "",
            "start": {"date": event.event_date.isoformat()},
            "end": {"date": end_date.isoformat()},
        }
    start_dt = datetime.combine(event.event_date, event.event_time)
    end_dt = start_dt + timedelta(minutes=30)
    return {
        "summary": event.title,
        "description": event.description or "",
        "start": {"dateTime": start_dt.isoformat()},
        "end": {"dateTime": end_dt.isoformat()},
    }


def _event_for_schedule_slot(slot, course) -> dict:
    anchor = _first_occurrence_on_or_after(course.starts_on, slot.weekday)
    start_dt = datetime.combine(anchor, slot.start_time)
    end_dt = datetime.combine(anchor, slot.end_time)
    until = google_client.weekly_recurrence_until(course.ends_on)
    return {
        "summary": "Clase presencial",
        "location": slot.location or "",
        "start": {"dateTime": start_dt.isoformat()},
        "end": {"dateTime": end_dt.isoformat()},
        "recurrence": [f"RRULE:FREQ=WEEKLY;UNTIL={until}"],
    }


def sync_course(
    db: Session,
    settings: Settings,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
) -> CourseGoogleSync:
    course = _require_course_with_access(db, current, user_id, course_id)
    connection = calendar_sync_repo.get_connection_for_user(db, user_id)
    if connection is None:
        raise UnprocessableError("Conecta tu cuenta de Google antes de sincronizar.")

    access_token = _ensure_valid_access_token(db, settings, connection)

    existing = calendar_sync_repo.get_course_sync(db, user_id, course_id)
    if existing is not None:
        google_client.delete_calendar(access_token, existing.google_calendar_id)

    calendar_id = google_client.create_calendar(
        access_token, _course_calendar_title(db, current, course)
    )

    tz = ZoneInfo(settings.school_timezone)
    for assignment in learning_service.list_assignments(db, current, user_id, course_id):
        if assignment.status != "published":
            continue
        event = _event_for_assignment(assignment, tz)
        google_client.insert_event(access_token, calendar_id, event)
    for calendar_event in learning_service.list_calendar_events(db, current, user_id, course_id):
        event = _event_for_calendar_event(calendar_event)
        google_client.insert_event(access_token, calendar_id, event)
    for slot in academics_repo.list_schedule_slots(db, current.school_id, course_id):
        event = _event_for_schedule_slot(slot, course)
        google_client.insert_event(access_token, calendar_id, event)

    sync_row = calendar_sync_repo.upsert_course_sync(
        db,
        existing=existing,
        school_id=current.school_id,
        user_id=user_id,
        course_id=course_id,
        google_calendar_id=calendar_id,
        synced_at=datetime.now(UTC),
    )
    db.commit()
    db.refresh(sync_row)
    return sync_row


def unsync_course(
    db: Session,
    settings: Settings,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
) -> None:
    _require_course_with_access(db, current, user_id, course_id)
    sync_row = calendar_sync_repo.get_course_sync(db, user_id, course_id)
    if sync_row is None:
        return
    connection = calendar_sync_repo.get_connection_for_user(db, user_id)
    if connection is not None:
        access_token = _ensure_valid_access_token(db, settings, connection)
        google_client.delete_calendar(access_token, sync_row.google_calendar_id)
    calendar_sync_repo.delete_course_sync(db, sync_row)
    db.commit()
