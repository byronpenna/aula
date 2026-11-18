from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.calendar_sync.models import (
    CourseGoogleSync,
    GoogleCalendarConnection,
    GoogleOAuthState,
)


def get_connection_for_user(db: Session, user_id: uuid.UUID) -> GoogleCalendarConnection | None:
    stmt = select(GoogleCalendarConnection).where(GoogleCalendarConnection.user_id == user_id)
    return db.execute(stmt).scalar_one_or_none()


def create_oauth_state(
    db: Session, *, state: str, user_id: uuid.UUID, return_to: str
) -> GoogleOAuthState:
    row = GoogleOAuthState(state=state, user_id=user_id, return_to=return_to)
    db.add(row)
    db.flush()
    return row


def pop_oauth_state(db: Session, state: str) -> GoogleOAuthState | None:
    """Lee y borra la fila en el mismo paso (de un solo uso): si el navegador
    vuelve a disparar el callback (doble clic, reintento), el segundo intento ya
    no encuentra el `state` y falla limpio en vez de duplicar la conexión."""
    row = db.get(GoogleOAuthState, state)
    if row is not None:
        db.delete(row)
        db.flush()
    return row


def get_course_sync(
    db: Session, user_id: uuid.UUID, course_id: uuid.UUID
) -> CourseGoogleSync | None:
    stmt = select(CourseGoogleSync).where(
        CourseGoogleSync.user_id == user_id, CourseGoogleSync.course_id == course_id
    )
    return db.execute(stmt).scalar_one_or_none()


def list_course_syncs_for_user(db: Session, user_id: uuid.UUID) -> list[CourseGoogleSync]:
    stmt = select(CourseGoogleSync).where(CourseGoogleSync.user_id == user_id)
    return list(db.execute(stmt).scalars().all())


def delete_course_sync(db: Session, row: CourseGoogleSync) -> None:
    db.delete(row)


def upsert_course_sync(
    db: Session,
    *,
    existing: CourseGoogleSync | None,
    school_id: uuid.UUID,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
    google_calendar_id: str,
    synced_at: datetime,
) -> CourseGoogleSync:
    if existing is not None:
        existing.google_calendar_id = google_calendar_id
        existing.synced_at = synced_at
        return existing
    row = CourseGoogleSync(
        school_id=school_id,
        user_id=user_id,
        course_id=course_id,
        google_calendar_id=google_calendar_id,
        synced_at=synced_at,
    )
    db.add(row)
    return row
