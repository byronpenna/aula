from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.attendance.models import AttendanceRecord, AttendanceSession


def get_session(
    db: Session, school_id: uuid.UUID, course_id: uuid.UUID, session_date: date
) -> AttendanceSession | None:
    stmt = select(AttendanceSession).where(
        AttendanceSession.school_id == school_id,
        AttendanceSession.course_id == course_id,
        AttendanceSession.session_date == session_date,
    )
    return db.execute(stmt).scalar_one_or_none()


def list_records_for_session(
    db: Session, school_id: uuid.UUID, session_id: uuid.UUID
) -> list[AttendanceRecord]:
    stmt = select(AttendanceRecord).where(
        AttendanceRecord.school_id == school_id, AttendanceRecord.session_id == session_id
    )
    return list(db.execute(stmt).scalars().all())


def get_record(
    db: Session, school_id: uuid.UUID, session_id: uuid.UUID, student_id: uuid.UUID
) -> AttendanceRecord | None:
    stmt = select(AttendanceRecord).where(
        AttendanceRecord.school_id == school_id,
        AttendanceRecord.session_id == session_id,
        AttendanceRecord.student_id == student_id,
    )
    return db.execute(stmt).scalar_one_or_none()


def list_sessions_for_course(
    db: Session, school_id: uuid.UUID, course_id: uuid.UUID
) -> list[AttendanceSession]:
    stmt = (
        select(AttendanceSession)
        .where(AttendanceSession.school_id == school_id, AttendanceSession.course_id == course_id)
        .order_by(AttendanceSession.session_date.desc())
    )
    return list(db.execute(stmt).scalars().all())


def list_records_for_student(
    db: Session, school_id: uuid.UUID, student_id: uuid.UUID
) -> list[tuple[AttendanceRecord, AttendanceSession]]:
    """Historial completo de un alumno (ficha del alumno), con la sesión (fecha,
    curso) de cada registro — atraviesa todos los cursos, no uno puntual."""
    stmt = (
        select(AttendanceRecord, AttendanceSession)
        .join(AttendanceSession, AttendanceSession.id == AttendanceRecord.session_id)
        .where(
            AttendanceRecord.school_id == school_id, AttendanceRecord.student_id == student_id
        )
        .order_by(AttendanceSession.session_date.desc())
    )
    return [(row[0], row[1]) for row in db.execute(stmt).all()]
