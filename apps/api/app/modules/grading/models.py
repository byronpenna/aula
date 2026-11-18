from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import DateTime, ForeignKey, Numeric, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, SchoolScopedMixin, TimestampMixin, UUIDPKMixin


class Rubric(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Rúbrica de evaluación de una materia-grado (`SubjectGradeLevel`, ver
    `app/modules/academics/models.py`) para un período puntual del año (sección
    nueva, notas): sus criterios y pesos pueden cambiar de un período a otro, así
    que cada período tiene su propia fila en vez de reutilizar una sola para todo
    el año. Todos los `Course` que comparten esa materia-grado (distintas
    secciones, distintos docentes) comparten automáticamente esta misma rúbrica."""

    __tablename__ = "rubrics"
    __table_args__ = (
        UniqueConstraint(
            "subject_grade_level_id", "grading_period_id", name="uq_rubric_subject_grade_period"
        ),
    )

    subject_grade_level_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("subject_grade_levels.id"), nullable=False, index=True
    )
    grading_period_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("grading_periods.id"), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(nullable=False, default="active")


class RubricCriterion(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Componente evaluable de una rúbrica (ej. "Tareas", "Examen",
    "Participación"), con su puntaje máximo dentro del período: la escala total
    (sobre 10, sobre 100, etc.) la define el colegio con la suma de los
    `max_points` de sus criterios activos — sección 21 del documento de
    arquitectura deja la escala de notas como decisión de negocio abierta, así
    que este modelo no asume ninguna en particular (ver
    `docs/IMPLEMENTATION_STATUS.md`, "Riesgos conocidos")."""

    __tablename__ = "rubric_criteria"

    rubric_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("rubrics.id"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(nullable=False)
    max_points: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    sort_order: Mapped[int] = mapped_column(nullable=False, default=0)
    status: Mapped[str] = mapped_column(nullable=False, default="active")


class CriterionGrade(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Nota de un alumno en un criterio de rúbrica, dentro de un curso puntual
    (sección nueva, notas): "draft" solo lo ve quien administra el curso
    (docente encargado/admin/coordinación, mismo criterio que
    `academics/service.py::require_course_staff_access`); "published" también lo
    ve el propio alumno y su tutor (ver `grading/service.py::publish_course_period_grades`,
    acción separada que requiere `grade:publish`, nunca automática al grabar)."""

    __tablename__ = "criterion_grades"
    __table_args__ = (
        UniqueConstraint(
            "course_id", "student_id", "rubric_criterion_id", name="uq_criterion_grade_student"
        ),
    )

    course_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("courses.id"), nullable=False, index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("student_profiles.id"), nullable=False, index=True
    )
    rubric_criterion_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("rubric_criteria.id"), nullable=False, index=True
    )
    score: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    status: Mapped[str] = mapped_column(nullable=False, default="draft")
    recorded_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )


class CriterionGradeRevision(UUIDPKMixin, Base):
    """Inmutable: nunca se hace UPDATE de una revisión existente, solo INSERT de
    la siguiente (mismo criterio que `learning.models.SubmissionRevision`) — así
    queda un historial de quién cambió una nota y cuándo, incluso después de
    publicada."""

    __tablename__ = "criterion_grade_revisions"
    __table_args__ = (
        UniqueConstraint(
            "criterion_grade_id", "revision_number", name="uq_criterion_grade_revision"
        ),
    )

    criterion_grade_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("criterion_grades.id"), nullable=False
    )
    revision_number: Mapped[int] = mapped_column(nullable=False)
    score: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    changed_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
