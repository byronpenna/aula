from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy import Date, ForeignKey, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, SchoolScopedMixin, TimestampMixin, UUIDPKMixin


class AttendanceSession(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Asistencia tomada de un curso puntual en una fecha (sección "Asistencia por
    clase", `docs/MEJORAS_PENDIENTES.md`): una sola por `(course_id, session_date)`,
    sin atarse a una franja horaria (`CourseScheduleSlot`) — alcanza con la fecha
    para el caso de uso real de un colegio con una sola jornada diaria por curso."""

    __tablename__ = "attendance_sessions"
    __table_args__ = (
        UniqueConstraint("course_id", "session_date", name="uq_attendance_session_course_date"),
    )

    course_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("courses.id"), nullable=False, index=True
    )
    session_date: Mapped[date] = mapped_column(Date, nullable=False)
    taken_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    notes: Mapped[str | None] = mapped_column(nullable=True)


class AttendanceRecord(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Estado de un alumno dentro de una sesión de asistencia: `status` es un
    string llano (`present`/`absent`/`late`/`justified`), mismo criterio que el
    resto del catálogo (`Rubric.status`, `CriterionGrade.status`) — sin
    `CheckConstraint` ni enum de Postgres, la validación del valor vive en
    `attendance/service.py`. `justification` solo tiene sentido con `justified`,
    pero no se obliga a nivel de columna por el mismo motivo."""

    __tablename__ = "attendance_records"
    __table_args__ = (
        UniqueConstraint("session_id", "student_id", name="uq_attendance_record_session_student"),
    )

    session_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("attendance_sessions.id"), nullable=False, index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("student_profiles.id"), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(nullable=False)
    justification: Mapped[str | None] = mapped_column(nullable=True)
    recorded_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
