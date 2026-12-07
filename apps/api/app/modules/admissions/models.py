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


class AdmissionTrack(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Tipo de bachillerato que ofrece el colegio ("Bachillerato General", "General
    con Diplomado", "Técnico Vocacional"…). Configurable por colegio desde
    Administración > Matrícula > Bachilleratos.

    `option_label` dice si el tipo exige elegir una opción y cómo se llama
    ("Diplomado", "Especialidad"); None = el tipo se elige solo, sin opciones.
    `code` es estable (lo guardan las solicitudes); el nombre se puede corregir.
    Nunca se borra: se desactiva para que las solicitudes viejas sigan mostrando
    su nombre."""

    __tablename__ = "admission_tracks"
    __table_args__ = (UniqueConstraint("school_id", "code", name="uq_admission_tracks_code"),)

    code: Mapped[str] = mapped_column(nullable=False)
    name: Mapped[str] = mapped_column(nullable=False)
    option_label: Mapped[str | None] = mapped_column(nullable=True)
    sort_order: Mapped[int] = mapped_column(nullable=False, default=0)
    active: Mapped[bool] = mapped_column(nullable=False, default=True)


class AdmissionProgram(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Opción dentro de un tipo de bachillerato: un diplomado o una especialidad
    técnica. Mismas reglas que `AdmissionTrack`: código estable, se desactiva."""

    __tablename__ = "admission_programs"
    __table_args__ = (UniqueConstraint("school_id", "code", name="uq_admission_programs_code"),)

    track_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("admission_tracks.id"), nullable=False, index=True
    )
    code: Mapped[str] = mapped_column(nullable=False)
    name: Mapped[str] = mapped_column(nullable=False)
    sort_order: Mapped[int] = mapped_column(nullable=False, default=0)
    active: Mapped[bool] = mapped_column(nullable=False, default=True)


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
    # Plan de pagos cuya primera cuota (la matrícula) se le anuncia a la familia
    # en la página pública. None: el plan por defecto del año (ver
    # admissions/enrollment.py::default_plan).
    payment_plan_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(
            "payment_plans.id", name="fk_admission_links_payment_plan", ondelete="SET NULL"
        ),
        nullable=True,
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
    # Códigos de AdmissionTrack / AdmissionProgram (no FK: la ficha conserva lo que
    # eligió la familia aunque la opción se desactive después). `program` es None
    # cuando el tipo de bachillerato no tiene opciones.
    track: Mapped[str] = mapped_column(nullable=False)
    program: Mapped[str | None] = mapped_column(nullable=True)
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
    # Alumno (Administración > Alumnos) que se creó o vinculó al aprobar la ficha.
    student_profile_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("student_profiles.id", name="fk_admission_applications_student"),
        nullable=True,
        index=True,
    )
    # Tutor (Administración > Tutores) del representante de la sección 06.
    guardian_profile_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("guardian_profiles.id", name="fk_admission_applications_guardian"),
        nullable=True,
    )
    # Inscripción en la sección del año, plan de pagos asignado y cobro de la
    # cuota de matrícula (su primera cuota) hechos al aprobar la ficha. SET NULL:
    # Contabilidad puede anular el pago o quitar el plan sin chocar con la ficha.
    enrollment_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(
            "enrollments.id", name="fk_admission_applications_enrollment", ondelete="SET NULL"
        ),
        nullable=True,
    )
    student_payment_plan_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(
            "student_payment_plans.id", name="fk_admission_applications_plan", ondelete="SET NULL"
        ),
        nullable=True,
    )
    payment_transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey(
            "payment_transactions.id", name="fk_admission_applications_payment", ondelete="SET NULL"
        ),
        nullable=True,
    )
