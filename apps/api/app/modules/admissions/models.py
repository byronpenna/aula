"""Matrícula (solicitud de matrícula del colegio, formulario "Matrícula 2027 - CCFL").

Dos entradas al mismo registro:
- interna: el personal llena la ficha dentro del aula y queda aprobada al guardarse;
- pública: el colegio genera un enlace (`AdmissionLink`) que se envía a los padres;
  lo que ellos envían queda `pending_review` hasta que alguien con
  `admissions:manage` verifica los datos y la aprueba o rechaza.

El contenido del formulario (secciones 01–08) va en `form` (JSONB) validado por
`schemas.AdmissionForm`; solo se sacan a columnas los campos por los que se lista
o filtra. La sección 09 ("Uso exclusivo del colegio") va en `school_use`.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, SchoolScopedMixin, TimestampMixin, UUIDPKMixin


class AdmissionLink(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Enlace público de matrícula. El `token` es el único secreto: quien lo tiene
    puede enviar solicitudes (nunca leerlas). Se revoca, no se borra, para que las
    solicitudes conserven de qué enlace vinieron."""

    __tablename__ = "admission_links"
    __table_args__ = (UniqueConstraint("token", name="uq_admission_links_token"),)

    token: Mapped[str] = mapped_column(nullable=False)
    label: Mapped[str] = mapped_column(nullable=False)
    school_year: Mapped[int] = mapped_column(nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # "active" | "revoked"
    status: Mapped[str] = mapped_column(nullable=False, default="active")
    created_by_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )


class AdmissionApplication(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    __tablename__ = "admission_applications"
    __table_args__ = (
        UniqueConstraint(
            "school_id", "school_year", "folio", name="uq_admission_school_year_folio"
        ),
    )

    school_year: Mapped[int] = mapped_column(nullable=False)
    # "N.º de ficha" del formulario impreso: correlativo por colegio y año.
    folio: Mapped[int] = mapped_column(nullable=False)
    # "internal" | "public"
    source: Mapped[str] = mapped_column(nullable=False)
    # "pending_review" | "approved" | "rejected"
    status: Mapped[str] = mapped_column(nullable=False, index=True)
    link_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("admission_links.id"), nullable=True
    )

    student_first_names: Mapped[str] = mapped_column(nullable=False)
    student_last_names: Mapped[str] = mapped_column(nullable=False)
    entry_type: Mapped[str] = mapped_column(nullable=False)
    grade: Mapped[str] = mapped_column(nullable=False)
    program: Mapped[str] = mapped_column(nullable=False)
    guardian_name: Mapped[str] = mapped_column(nullable=False)
    guardian_phone: Mapped[str] = mapped_column(nullable=False)

    form: Mapped[dict] = mapped_column(JSONB, nullable=False)
    school_use: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    reviewed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    review_notes: Mapped[str | None] = mapped_column(nullable=True)
