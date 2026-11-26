from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, Index, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, SchoolScopedMixin, TimestampMixin, UUIDPKMixin


class ConductCode(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Falta del catálogo de conducta de un colegio (`severity`: minor/moderate/
    severe). Un código usado nunca se borra, solo se archiva (`status`), para no
    romper el historial. `system_key` marca los códigos que genera la acumulación
    automática (ver `catalog.ESCALATION_RULES`); son únicos por colegio."""

    __tablename__ = "conduct_codes"
    __table_args__ = (
        UniqueConstraint("school_id", "code", name="uq_conduct_code_school_code"),
        Index(
            "uq_conduct_code_school_system_key",
            "school_id",
            "system_key",
            unique=True,
            postgresql_where=text("system_key IS NOT NULL"),
        ),
    )

    code: Mapped[str] = mapped_column(nullable=False)
    severity: Mapped[str] = mapped_column(nullable=False)
    title: Mapped[str] = mapped_column(nullable=False)
    description: Mapped[str | None] = mapped_column(nullable=True)
    sort_order: Mapped[int] = mapped_column(nullable=False, default=0)
    status: Mapped[str] = mapped_column(nullable=False, default="active")
    system_key: Mapped[str | None] = mapped_column(nullable=True)


class ConductMeasure(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Medida disciplinaria del catálogo del colegio (amonestación, citación a
    tutores, etc.) que se elige al resolver un caso."""

    __tablename__ = "conduct_measures"
    __table_args__ = (UniqueConstraint("school_id", "name", name="uq_conduct_measure_school_name"),)

    name: Mapped[str] = mapped_column(nullable=False)
    description: Mapped[str | None] = mapped_column(nullable=True)
    sort_order: Mapped[int] = mapped_column(nullable=False, default=0)
    status: Mapped[str] = mapped_column(nullable=False, default="active")


class ConductReport(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Aplicación de un código de conducta a un alumno.

    `severity` y `code_label` se copian del código al registrar: editar el
    catálogo después no cambia los casos ya registrados. `status`: open/resolved/
    voided. `source`: manual o automatic (acumulación). `escalated_into_id`
    apunta al caso generado cuando esta falta se sumó a una acumulación; una
    falta ya acumulada no vuelve a contar para otra."""

    __tablename__ = "conduct_reports"
    __table_args__ = (Index("ix_conduct_reports_school_student", "school_id", "student_id"),)

    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("student_profiles.id"), nullable=False
    )
    code_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("conduct_codes.id"), nullable=False
    )
    course_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("courses.id"), nullable=True, index=True
    )
    occurred_on: Mapped[date] = mapped_column(Date, nullable=False)
    severity: Mapped[str] = mapped_column(nullable=False)
    code_label: Mapped[str] = mapped_column(nullable=False)
    description: Mapped[str | None] = mapped_column(nullable=True)
    source: Mapped[str] = mapped_column(nullable=False, default="manual")
    status: Mapped[str] = mapped_column(nullable=False, default="open")
    reported_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    escalated_into_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("conduct_reports.id"), nullable=True, index=True
    )
    measure_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("conduct_measures.id"), nullable=True
    )
    resolution_notes: Mapped[str | None] = mapped_column(nullable=True)
    resolved_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    void_reason: Mapped[str | None] = mapped_column(nullable=True)
    voided_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
