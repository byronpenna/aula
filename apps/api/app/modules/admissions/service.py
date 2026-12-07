from __future__ import annotations

import secrets
import unicodedata
import uuid
from datetime import UTC, date, datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.errors import ConflictError, NotFoundError
from app.modules.admissions import catalog, enrollment
from app.modules.admissions.models import AdmissionApplication, AdmissionLink
from app.modules.admissions.schemas import (
    AdmissionApprove,
    AdmissionForm,
    AdmissionLinkCreate,
    AdmissionPreview,
    AdmissionReject,
    AdmissionUpdate,
    InternalAdmissionCreate,
    SchoolUseData,
)
from app.modules.identity.models import (
    AuditEvent,
    GuardianProfile,
    GuardianStudentLink,
    School,
    StudentProfile,
    User,
)
from app.modules.identity.service import record_audit_event

# ---- Enlaces públicos ----


def list_links(db: Session, current: CurrentMembership) -> list[dict]:
    counts = dict(
        db.execute(
            select(AdmissionApplication.link_id, func.count())
            .where(
                AdmissionApplication.school_id == current.school_id,
                AdmissionApplication.link_id.is_not(None),
            )
            .group_by(AdmissionApplication.link_id)
        ).all()
    )
    links = db.scalars(
        select(AdmissionLink)
        .where(AdmissionLink.school_id == current.school_id)
        .order_by(AdmissionLink.created_at.desc())
    ).all()
    return [_link_out(db, link, counts.get(link.id, 0)) for link in links]


def create_link(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    payload: AdmissionLinkCreate,
    request_id: str | None,
) -> dict:
    if payload.payment_plan_id is not None:
        enrollment.validate_link_plan(
            db, current.school_id, payload.school_year, payload.payment_plan_id
        )
    link = AdmissionLink(
        school_id=current.school_id,
        token=secrets.token_urlsafe(24),
        label=payload.label.strip(),
        school_year=payload.school_year,
        expires_at=payload.expires_at,
        status="active",
        created_by_user_id=user_id,
        payment_plan_id=payload.payment_plan_id,
    )
    db.add(link)
    db.flush()
    _audit(db, current, user_id, "admission_link.create", "admission_link", link.id, {
        "label": link.label, "school_year": link.school_year,
    }, request_id)
    db.commit()
    return _link_out(db, link, 0)


def revoke_link(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    link_id: uuid.UUID,
    request_id: str | None,
) -> dict:
    link = db.get(AdmissionLink, link_id)
    if link is None or link.school_id != current.school_id:
        raise NotFoundError("El enlace indicado no existe.")
    link.status = "revoked"
    _audit(db, current, user_id, "admission_link.revoke", "admission_link", link.id, {}, request_id)
    db.commit()
    count = db.scalar(
        select(func.count()).where(AdmissionApplication.link_id == link.id)
    )
    return _link_out(db, link, count or 0)


def _link_out(db: Session, link: AdmissionLink, submissions: int) -> dict:
    plan, fee = enrollment.link_plan(db, link)
    return {
        "payment_plan_id": plan.id if plan else None,
        "payment_plan_name": plan.name if plan else None,
        "enrollment_fee": fee,
        "id": link.id,
        "token": link.token,
        "label": link.label,
        "school_year": link.school_year,
        "expires_at": link.expires_at,
        "status": link.status,
        "created_at": link.created_at,
        "submissions": submissions,
    }


def _usable_link(db: Session, token: str) -> AdmissionLink:
    """Mismo 404 para token inexistente, revocado o vencido: no se distingue cuál
    para no confirmar que un token adivinado existió alguna vez."""
    link = db.scalar(select(AdmissionLink).where(AdmissionLink.token == token))
    if (
        link is None
        or link.status != "active"
        or (link.expires_at is not None and link.expires_at <= datetime.now(UTC))
    ):
        raise NotFoundError("Este enlace de matrícula no existe o ya no está disponible.")
    return link


def get_public_link(db: Session, token: str) -> dict:
    link = _usable_link(db, token)
    school = db.get(School, link.school_id)
    _, fee = enrollment.link_plan(db, link)
    return {
        "school_name": school.name if school else "",
        "school_year": link.school_year,
        "catalog": catalog.get_public_catalog(db, link.school_id),
        "enrollment_fee": fee,
    }


def submit_public(db: Session, token: str, form: AdmissionForm) -> dict:
    link = _usable_link(db, token)
    catalog.validate_academic(db, link.school_id, form.academic)
    application = _create_application(
        db,
        school_id=link.school_id,
        school_year=link.school_year,
        source="public",
        status="pending_review",
        form=form,
        school_use=SchoolUseData(),
        link_id=link.id,
        created_by_user_id=None,
    )
    record_audit_event(
        db,
        school_id=link.school_id,
        actor_id=None,
        action="admission.submit_public",
        target_type="admission_application",
        target_id=str(application.id),
        changes={"link_id": str(link.id), "folio": application.folio},
    )
    db.commit()
    return {"folio": application.folio, "school_year": application.school_year}


# ---- Solicitudes ----


def create_internal(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    payload: InternalAdmissionCreate,
    request_id: str | None,
) -> AdmissionApplication:
    """La matrícula interna la llena el personal con acceso al aula: los datos ya se
    verificaron en persona, así que queda aprobada al guardarse."""
    application = register_internal(db, current, user_id, payload, request_id)
    db.commit()
    return application


def register_internal(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    payload: InternalAdmissionCreate,
    request_id: str | None,
    *,
    source_action: str = "admission.create_internal",
) -> AdmissionApplication:
    """Igual que create_internal pero sin commit: la carga masiva (bulk.py) registra
    todas las fichas del archivo en una sola transacción."""
    catalog.validate_academic(db, current.school_id, payload.form.academic)
    file_number = (payload.school_use.file_number or "").strip()
    student = None
    if file_number:
        # Con expediente anotado se verifica antes de crear la ficha; sin él, el
        # número "<año>-<ficha>" depende del folio y se resuelve después.
        student = _match_student(
            db,
            current.school_id,
            first=payload.form.student.first_names,
            last=payload.form.student.last_names,
            birth_date=payload.form.student.birth_date,
            student_number=file_number,
        )
    # Inscripción, plan y pago de la matrícula: obligatorios, validados antes de
    # crear nada.
    enrollment_plan = enrollment.plan_enrollment(
        db, current.school_id, payload.school_year, student, payload.enrollment
    )
    now = datetime.now(UTC)
    application = _create_application(
        db,
        school_id=current.school_id,
        school_year=payload.school_year,
        source="internal",
        status="approved",
        form=payload.form,
        school_use=payload.school_use,
        link_id=None,
        created_by_user_id=user_id,
        reviewed_by_user_id=user_id,
        reviewed_at=now,
    )
    _audit(db, current, user_id, source_action, "admission_application",
           application.id, {"folio": application.folio}, request_id)
    if student is None and not file_number:
        student = _plan_student(db, current.school_id, application, application.school_use)
        if student is not None:
            # Se encontró por nombre y nacimiento: revalidar contra lo que ya tiene.
            enrollment_plan = enrollment.plan_enrollment(
                db, current.school_id, payload.school_year, student, payload.enrollment
            )
    profile = _link_student(db, current, user_id, application, student, request_id)
    _link_guardian(db, current, user_id, application, profile, request_id)
    enrollment.apply_enrollment(
        db, current, user_id, application, profile, enrollment_plan, request_id
    )
    return application


def list_applications(
    db: Session,
    current: CurrentMembership,
    *,
    status: str | None,
    school_year: int | None,
    q: str | None,
) -> list[AdmissionApplication]:
    stmt = select(AdmissionApplication).where(
        AdmissionApplication.school_id == current.school_id
    )
    if status:
        stmt = stmt.where(AdmissionApplication.status == status)
    if school_year:
        stmt = stmt.where(AdmissionApplication.school_year == school_year)
    if q and q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(
            (AdmissionApplication.student_first_names.ilike(term))
            | (AdmissionApplication.student_last_names.ilike(term))
            | (AdmissionApplication.guardian_name.ilike(term))
        )
    stmt = stmt.order_by(AdmissionApplication.created_at.desc()).limit(500)
    return list(db.scalars(stmt).all())


def get_application(db: Session, current: CurrentMembership, application_id: uuid.UUID) -> dict:
    return _detail(db, _require(db, current, application_id))


def update_application(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    application_id: uuid.UUID,
    payload: AdmissionUpdate,
    request_id: str | None,
) -> dict:
    application = _require(db, current, application_id)
    if application.status == "rejected":
        raise ConflictError("La solicitud fue rechazada; ya no se puede editar.")
    changed: list[str] = []
    if payload.form is not None:
        catalog.validate_academic(
            db,
            current.school_id,
            payload.form.academic,
            previous_track=application.track,
            previous_program=application.program,
        )
        _apply_form(application, payload.form)
        changed.append("form")
    if payload.school_use is not None:
        application.school_use = payload.school_use.model_dump(mode="json")
        changed.append("school_use")
    if payload.form is not None and application.student_profile_id is not None:
        # Corregir el bachillerato en una ficha ya aprobada corrige también lo que
        # cursa el alumno; los nombres no, porque en Alumnos se pueden haber
        # ajustado aparte.
        student = db.get(StudentProfile, application.student_profile_id)
        if student is not None:
            student.track_code = application.track
            student.program_code = application.program
    _audit(db, current, user_id, "admission.update", "admission_application", application.id,
           {"fields": changed}, request_id)
    db.commit()
    return _detail(db, application)


def approve(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    application_id: uuid.UUID,
    payload: AdmissionApprove,
    request_id: str | None,
) -> dict:
    application = _require(db, current, application_id)
    if application.status != "pending_review":
        raise ConflictError("Solo se puede aprobar una solicitud pendiente de revisión.")
    school_use = (
        payload.school_use.model_dump(mode="json")
        if payload.school_use is not None
        else application.school_use
    )
    student = _plan_student(db, current.school_id, application, school_use)
    enrollment_plan = enrollment.plan_enrollment(
        db, current.school_id, application.school_year, student, payload.enrollment
    )
    application.school_use = school_use
    application.status = "approved"
    application.reviewed_by_user_id = user_id
    application.reviewed_at = datetime.now(UTC)
    application.review_notes = (payload.notes or "").strip() or None
    _audit(db, current, user_id, "admission.approve", "admission_application", application.id,
           {"folio": application.folio}, request_id)
    profile = _link_student(db, current, user_id, application, student, request_id)
    _link_guardian(db, current, user_id, application, profile, request_id)
    enrollment.apply_enrollment(
        db, current, user_id, application, profile, enrollment_plan, request_id
    )
    db.commit()
    return _detail(db, application)


def add_student(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    application_id: uuid.UUID,
    request_id: str | None,
) -> dict:
    """Para fichas aprobadas antes de que aprobar creara el alumno y su tutor:
    crea o vincula lo que falte (alumno, tutor o ambos)."""
    application = _require(db, current, application_id)
    if application.status != "approved":
        raise ConflictError("Solo una matrícula aprobada se puede agregar a Alumnos.")
    if application.student_profile_id is not None and application.guardian_profile_id is not None:
        raise ConflictError("Esta matrícula ya tiene su alumno y su tutor.")
    if application.student_profile_id is not None:
        # Ya tiene alumno: no se toca (pudo editarse en Alumnos), solo falta el tutor.
        profile = db.get(StudentProfile, application.student_profile_id)
    else:
        student = _plan_student(db, current.school_id, application, application.school_use)
        profile = _link_student(db, current, user_id, application, student, request_id)
    _link_guardian(db, current, user_id, application, profile, request_id)
    db.commit()
    return _detail(db, application)


def reject(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    application_id: uuid.UUID,
    payload: AdmissionReject,
    request_id: str | None,
) -> dict:
    application = _require(db, current, application_id)
    if application.status != "pending_review":
        raise ConflictError("Solo se puede rechazar una solicitud pendiente de revisión.")
    application.status = "rejected"
    application.reviewed_by_user_id = user_id
    application.reviewed_at = datetime.now(UTC)
    application.review_notes = payload.notes.strip()
    _audit(db, current, user_id, "admission.reject", "admission_application", application.id,
           {"folio": application.folio}, request_id)
    db.commit()
    return _detail(db, application)


def approval_preview(
    db: Session,
    current: CurrentMembership,
    application_id: uuid.UUID,
    payload: AdmissionPreview,
) -> dict:
    """Qué registros creará o reutilizará la aprobación, con los datos que el
    revisor tiene en pantalla (aunque todavía no los haya guardado). Solo lee.
    Un número de expediente ajeno no es un error HTTP aquí: se devuelve en
    `blocking_error` para mostrarlo junto a la vista previa."""
    application = _require(db, current, application_id)
    if application.status != "pending_review":
        raise ConflictError("Solo se puede previsualizar una solicitud pendiente de revisión.")
    form = (
        payload.form.model_dump(mode="json") if payload.form is not None else application.form
    )
    school_use = (
        payload.school_use.model_dump(mode="json")
        if payload.school_use is not None
        else application.school_use
    )
    student_data = form.get("student") or {}
    academic = form.get("academic") or {}
    first, last = student_data.get("first_names", ""), student_data.get("last_names", "")
    birth_date = _birth_date(form)
    student_number = _student_number(school_use, application.school_year, application.folio)
    tracks, programs = catalog.names_by_code(db, current.school_id)
    track_name, option_label = tracks.get(academic.get("track"), (academic.get("track"), None))
    program_name = programs.get(academic.get("program"), academic.get("program"))

    blocking_error = None
    try:
        existing = _match_student(
            db, current.school_id, first=first, last=last,
            birth_date=birth_date, student_number=student_number,
        )
    except ConflictError as error:
        existing, blocking_error = None, error.message

    section_id, section_name = enrollment.current_section(
        db, current.school_id, existing, application.school_year
    )
    student = {
        "current_section_id": section_id,
        "current_section": section_name,
        "action": "link" if existing else "create",
        "id": existing.id if existing else None,
        "student_number": existing.student_number if existing else student_number,
        "full_name": f"{first} {last}".strip(),
        "birth_date": birth_date,
        "track_name": track_name,
        "option_label": option_label,
        "program_name": program_name,
    }

    guardian_form = form.get("guardian") or {}
    guardian = None
    if _clean(guardian_form.get("full_name")):
        match = _match_guardian(db, current.school_id, guardian_form)
        fields = _guardian_fields(form)
        fills = (
            [
                _GUARDIAN_FIELD_LABELS[field]
                for field, value in fields.items()
                if value and not getattr(match, field)
            ]
            if match
            else []
        )
        already_linked = bool(
            match
            and existing
            and db.scalar(
                select(GuardianStudentLink.id).where(
                    GuardianStudentLink.school_id == current.school_id,
                    GuardianStudentLink.guardian_id == match.id,
                    GuardianStudentLink.student_id == existing.id,
                    GuardianStudentLink.status == "active",
                )
            )
        )
        guardian = {
            "action": "reuse" if match else "create",
            "id": match.id if match else None,
            "full_name": match.full_name if match else guardian_form["full_name"].strip(),
            "phone": (match.phone if match and match.phone else fields["phone"]),
            "national_id": (
                match.national_id if match and match.national_id else fields["national_id"]
            ),
            "email": (match.email if match and match.email else fields["email"]),
            "relationship": _relationship(guardian_form),
            "fills": fills,
            "link_exists": already_linked,
        }
    return {"student": student, "guardian": guardian, "blocking_error": blocking_error}


def _records(db: Session, application: AdmissionApplication) -> dict | None:
    """Registros que dejó la aprobación (Alumnos y Tutores), en su estado actual,
    y si se crearon con esta ficha o ya existían y solo se vincularon."""
    if application.student_profile_id is None and application.guardian_profile_id is None:
        return None
    created_ids = {
        event.target_id
        for event in db.scalars(
            select(AuditEvent).where(
                AuditEvent.school_id == application.school_id,
                AuditEvent.action.in_(["student_profile.create", "guardian_profile.create"]),
                AuditEvent.changes["admission_id"].astext == str(application.id),
            )
        ).all()
    }
    student = None
    profile = (
        db.get(StudentProfile, application.student_profile_id)
        if application.student_profile_id
        else None
    )
    if profile is not None:
        tracks, programs = catalog.names_by_code(db, application.school_id)
        track_name, option_label = tracks.get(profile.track_code, (profile.track_code, None))
        student = {
            "id": profile.id,
            "created": str(profile.id) in created_ids,
            "student_number": profile.student_number,
            "full_name": " ".join(filter(None, [profile.first_name, profile.last_name])),
            "birth_date": profile.birth_date,
            "track_name": track_name,
            "option_label": option_label,
            "program_name": programs.get(profile.program_code, profile.program_code),
        }
    guardian = None
    tutor = (
        db.get(GuardianProfile, application.guardian_profile_id)
        if application.guardian_profile_id
        else None
    )
    if tutor is not None:
        link = (
            db.scalar(
                select(GuardianStudentLink).where(
                    GuardianStudentLink.guardian_id == tutor.id,
                    GuardianStudentLink.student_id == profile.id,
                    GuardianStudentLink.status == "active",
                )
            )
            if profile is not None
            else None
        )
        guardian = {
            "id": tutor.id,
            "created": str(tutor.id) in created_ids,
            "full_name": tutor.full_name,
            "phone": tutor.phone,
            "national_id": tutor.national_id,
            "email": tutor.email,
            "relationship": link.relationship_label if link else None,
        }
    return {
        "student": student,
        "guardian": guardian,
        "enrollment": enrollment.record(db, application),
    }


# ---- Internos ----


def _normalize(text: str | None) -> str:
    plain = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    return " ".join(plain.lower().split())


def _same_person(profile: StudentProfile, first: str, last: str, birth_date) -> bool:
    return (
        _normalize(profile.first_name) == _normalize(first)
        and _normalize(profile.last_name) == _normalize(last)
        and (profile.birth_date is None or profile.birth_date == birth_date)
    )


def _birth_date(form: dict):
    raw = (form.get("student") or {}).get("birth_date")
    return date.fromisoformat(raw) if raw else None


def _match_student(
    db: Session,
    school_id: uuid.UUID,
    *,
    first: str,
    last: str,
    birth_date,
    student_number: str,
) -> StudentProfile | None:
    """Alumno existente que corresponde a la ficha, o None si hay que crearlo. Solo
    lee: se llama ANTES de aprobar, para que un número de expediente que ya es de
    OTRO alumno detenga la aprobación sin dejar nada a medias."""
    profile = db.scalar(
        select(StudentProfile).where(
            StudentProfile.school_id == school_id,
            StudentProfile.student_number == student_number,
        )
    )
    if profile is not None:
        if _same_person(profile, first, last, birth_date):
            return profile
        owner = " ".join(filter(None, [profile.first_name, profile.last_name])) or "otro alumno"
        raise ConflictError(
            f"El número de expediente {student_number} ya pertenece a {owner}. "
            "Corrija el número de expediente en la sección 09 y vuelva a intentar."
        )
    if birth_date is None:
        return None
    # Mismo alumno con otro número (p. ej. antiguo ingreso sin expediente anotado).
    candidates = db.scalars(
        select(StudentProfile).where(
            StudentProfile.school_id == school_id, StudentProfile.birth_date == birth_date
        )
    ).all()
    return next((c for c in candidates if _same_person(c, first, last, birth_date)), None)


def _student_number(school_use: dict, school_year: int, folio: int | None) -> str:
    file_number = ((school_use or {}).get("file_number") or "").strip()
    if file_number:
        return file_number
    return f"{school_year}-{folio:04d}" if folio is not None else ""


def _plan_student(
    db: Session, school_id: uuid.UUID, application: AdmissionApplication, school_use: dict
) -> StudentProfile | None:
    if application.student_profile_id is not None:
        return db.get(StudentProfile, application.student_profile_id)
    return _match_student(
        db,
        school_id,
        first=application.student_first_names,
        last=application.student_last_names,
        birth_date=_birth_date(application.form),
        student_number=_student_number(school_use, application.school_year, application.folio),
    )


def _link_student(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    application: AdmissionApplication,
    profile: StudentProfile | None,
    request_id: str | None,
) -> StudentProfile:
    """Crea el alumno de una matrícula aprobada en Administración > Alumnos, o
    vincula el que ya existe (antiguo ingreso, reingreso, ficha repetida), y le
    asigna el bachillerato elegido. Número de alumno: el número de expediente de
    la sección 09 o, si no se llenó, "<año>-<ficha>" (p. ej. 2027-0001)."""
    birth_date = _birth_date(application.form)
    created = profile is None
    if profile is None:
        profile = StudentProfile(
            school_id=current.school_id,
            student_number=_student_number(
                application.school_use, application.school_year, application.folio
            ),
            first_name=application.student_first_names,
            last_name=application.student_last_names,
            birth_date=birth_date,
        )
        db.add(profile)
    elif profile.birth_date is None:
        profile.birth_date = birth_date
    profile.track_code = application.track
    profile.program_code = application.program
    db.flush()

    application.student_profile_id = profile.id
    record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="student_profile.create" if created else "student_profile.update",
        target_type="student_profile",
        target_id=str(profile.id),
        changes={"source": "admission", "admission_id": str(application.id),
                 "track_code": profile.track_code, "program_code": profile.program_code},
        request_id=request_id,
    )
    return profile


def _digits(text: str | None) -> str:
    return "".join(ch for ch in (text or "") if ch.isdigit())


def _clean(value) -> str | None:
    value = (value or "").strip() if isinstance(value, str) else value
    return value or None


def _match_guardian(
    db: Session, school_id: uuid.UUID, guardian: dict
) -> GuardianProfile | None:
    """Tutor que ya existe en el colegio (p. ej. por un hermano matriculado antes):
    por DUI si la ficha lo trae; si no, por nombre y celular. Sin coincidencia
    clara se crea uno nuevo: un tutor repetido se corrige en Tutores, pero dos
    familias mezcladas en un mismo tutor no se notan hasta que es tarde."""
    profiles = db.scalars(
        select(GuardianProfile).where(GuardianProfile.school_id == school_id)
    ).all()
    dui = _digits(guardian.get("dui"))
    if dui:
        found = next((p for p in profiles if _digits(p.national_id) == dui), None)
        if found is not None:
            return found
    name = _normalize(guardian.get("full_name"))
    phone = _digits(guardian.get("phone"))
    if name and phone:
        return next(
            (
                p for p in profiles
                if _normalize(p.full_name) == name and _digits(p.phone) == phone
                and not (dui and _digits(p.national_id))  # otro DUI = otra persona
            ),
            None,
        )
    return None


_RELATIONSHIP_BY_WHO = {"father": "padre", "mother": "madre"}

_GUARDIAN_FIELD_LABELS = {
    "email": "correo",
    "phone": "celular",
    "national_id": "DUI",
    "address": "dirección",
    "profession": "profesión",
    "workplace": "lugar de trabajo",
}


def _guardian_fields(form: dict) -> dict:
    """Datos de contacto del tutor según la ficha. Si el representante es el
    padre o la madre, la sección 05 trae lugar de trabajo y oficio por
    separado; si no, solo el texto combinado de la sección 06."""
    guardian = form.get("guardian") or {}
    parent = (form.get("family") or {}).get(guardian.get("who") or "", {}) or {}
    return {
        "email": _clean(guardian.get("email")),
        "phone": _clean(guardian.get("phone")),
        "national_id": _clean(guardian.get("dui")),
        "address": _clean(guardian.get("address")),
        "profession": _clean(parent.get("occupation")),
        "workplace": _clean(parent.get("workplace")) or _clean(guardian.get("work_and_occupation")),
    }


def _relationship(guardian: dict) -> str:
    return (
        _clean(guardian.get("relationship"))
        or _RELATIONSHIP_BY_WHO.get(guardian.get("who"))
        or "representante"
    ).lower()


def _link_guardian(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    application: AdmissionApplication,
    student: StudentProfile,
    request_id: str | None,
) -> GuardianProfile | None:
    """Crea (o reutiliza) en Administración > Tutores al representante de la
    sección 06 y lo vincula al alumno."""
    if application.guardian_profile_id is not None:
        return db.get(GuardianProfile, application.guardian_profile_id)
    form = application.form or {}
    guardian = form.get("guardian") or {}
    if not _clean(guardian.get("full_name")):
        return None

    profile = _match_guardian(db, current.school_id, guardian)
    created = profile is None
    fields = _guardian_fields(form)
    if profile is None:
        profile = GuardianProfile(
            school_id=current.school_id, full_name=guardian["full_name"].strip(), **fields
        )
        db.add(profile)
    else:
        # Solo completa lo que falte: lo ya registrado en Tutores manda.
        for field, value in fields.items():
            if value and not getattr(profile, field):
                setattr(profile, field, value)
    db.flush()

    relationship = _relationship(guardian)
    link = db.scalar(
        select(GuardianStudentLink).where(
            GuardianStudentLink.school_id == current.school_id,
            GuardianStudentLink.guardian_id == profile.id,
            GuardianStudentLink.student_id == student.id,
            GuardianStudentLink.status == "active",
        )
    )
    if link is None:
        link = GuardianStudentLink(
            school_id=current.school_id,
            guardian_id=profile.id,
            student_id=student.id,
            relationship_label=relationship,
            status="active",
            valid_from=datetime.now(UTC).date(),
        )
        db.add(link)
        db.flush()

    application.guardian_profile_id = profile.id
    _audit(db, current, user_id,
           "guardian_profile.create" if created else "guardian_profile.update",
           "guardian_profile", profile.id,
           {"source": "admission", "admission_id": str(application.id),
            "student_id": str(student.id), "link_id": str(link.id)}, request_id)
    return profile


def _require(
    db: Session, current: CurrentMembership, application_id: uuid.UUID
) -> AdmissionApplication:
    application = db.get(AdmissionApplication, application_id)
    if application is None or application.school_id != current.school_id:
        raise NotFoundError("La solicitud de matrícula no existe.")
    return application


def _apply_form(application: AdmissionApplication, form: AdmissionForm) -> None:
    application.form = form.model_dump(mode="json")
    application.student_first_names = form.student.first_names
    application.student_last_names = form.student.last_names
    application.entry_type = form.entry_type
    application.grade = form.academic.grade
    application.track = form.academic.track
    application.program = form.academic.program
    application.guardian_name = form.guardian.full_name
    application.guardian_phone = form.guardian.phone


def _next_folio(db: Session, school_id: uuid.UUID, school_year: int) -> int:
    current_max = db.scalar(
        select(func.max(AdmissionApplication.folio)).where(
            AdmissionApplication.school_id == school_id,
            AdmissionApplication.school_year == school_year,
        )
    )
    return (current_max or 0) + 1


def _create_application(
    db: Session,
    *,
    school_id: uuid.UUID,
    school_year: int,
    source: str,
    status: str,
    form: AdmissionForm,
    school_use: SchoolUseData,
    link_id: uuid.UUID | None,
    created_by_user_id: uuid.UUID | None,
    reviewed_by_user_id: uuid.UUID | None = None,
    reviewed_at: datetime | None = None,
) -> AdmissionApplication:
    # El folio se calcula como máximo + 1; si dos envíos chocan, la restricción
    # única (colegio, año, folio) lo detecta y se reintenta con el siguiente.
    for _ in range(5):
        application = AdmissionApplication(
            school_id=school_id,
            school_year=school_year,
            folio=_next_folio(db, school_id, school_year),
            source=source,
            status=status,
            link_id=link_id,
            school_use=school_use.model_dump(mode="json"),
            created_by_user_id=created_by_user_id,
            reviewed_by_user_id=reviewed_by_user_id,
            reviewed_at=reviewed_at,
        )
        _apply_form(application, form)
        savepoint = db.begin_nested()
        db.add(application)
        try:
            savepoint.commit()
            return application
        except IntegrityError:
            savepoint.rollback()
    raise ConflictError("No se pudo asignar un número de ficha; intenta de nuevo.")


def _detail(db: Session, application: AdmissionApplication) -> dict:
    def name(user_id: uuid.UUID | None) -> str | None:
        if user_id is None:
            return None
        user = db.get(User, user_id)
        return user.display_name if user else None

    link = db.get(AdmissionLink, application.link_id) if application.link_id else None
    return {
        "id": application.id,
        "school_year": application.school_year,
        "folio": application.folio,
        "source": application.source,
        "status": application.status,
        "student_first_names": application.student_first_names,
        "student_last_names": application.student_last_names,
        "entry_type": application.entry_type,
        "grade": application.grade,
        "track": application.track,
        "program": application.program,
        "guardian_name": application.guardian_name,
        "guardian_phone": application.guardian_phone,
        "created_at": application.created_at,
        "reviewed_at": application.reviewed_at,
        "form": application.form,
        "school_use": application.school_use or {},
        "link_label": link.label if link else None,
        "created_by_name": name(application.created_by_user_id),
        "reviewed_by_name": name(application.reviewed_by_user_id),
        "review_notes": application.review_notes,
        "student_profile_id": application.student_profile_id,
        "guardian_profile_id": application.guardian_profile_id,
        "records": _records(db, application),
    }


def _audit(db, current, user_id, action, target_type, target_id, changes, request_id):
    record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action=action,
        target_type=target_type,
        target_id=str(target_id),
        changes=changes,
        request_id=request_id,
    )
