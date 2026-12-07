from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import DateTime, ForeignKey, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, SchoolScopedMixin, TimestampMixin, UUIDPKMixin


class School(UUIDPKMixin, TimestampMixin, Base):
    __tablename__ = "schools"

    name: Mapped[str] = mapped_column(nullable=False)
    payment_provider: Mapped[str] = mapped_column(nullable=False, server_default="wompi")
    timezone: Mapped[str] = mapped_column(nullable=False, default="America/El_Salvador")
    currency: Mapped[str] = mapped_column(nullable=False, default="USD")
    status: Mapped[str] = mapped_column(nullable=False, default="active")


class User(UUIDPKMixin, TimestampMixin, Base):
    __tablename__ = "users"

    # Nullable mientras el usuario está en estado de invitación sin primer login.
    cognito_sub: Mapped[str | None] = mapped_column(unique=True, nullable=True)
    display_name: Mapped[str] = mapped_column(nullable=False)
    email: Mapped[str | None] = mapped_column(nullable=True)
    status: Mapped[str] = mapped_column(nullable=False, default="invited")
    # Alias público tipo "@byronpena" para poder mencionar/tagear al usuario (p. ej.
    # en comentarios o anotaciones), sin importar su rol. Global (no por colegio,
    # igual que el resto de `User`): lo elige voluntariamente desde su perfil, nunca
    # se asigna automáticamente. Se guarda sin el "@" (se antepone solo al mostrarlo).
    handle: Mapped[str | None] = mapped_column(unique=True, nullable=True)
    # Número de contacto (con código de país, p. ej. "+50370000000") para poder
    # escribirle por WhatsApp desde la ficha de un alumno vinculado — se guarda
    # tal cual lo ingresa quien lo edita, sin formatear; wa.me solo necesita los
    # dígitos (ver StudentDetailPage.tsx, que limpia el resto al armar el enlace).
    phone: Mapped[str | None] = mapped_column(nullable=True)


class LocalAuthCredential(UUIDPKMixin, TimestampMixin, Base):
    """Credencial de desarrollo local únicamente. Nunca se usa fuera de APP_ENV=local
    (ver `core/security.py` y `core/config.py::_guard_local_auth`). No sustituye a
    Cognito; existe solo para poder iniciar sesión real (no un bypass de header) en
    el entorno local reproducible (sección 17)."""

    __tablename__ = "local_auth_credentials"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), unique=True, nullable=False
    )
    username: Mapped[str] = mapped_column(unique=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(nullable=False)


class SchoolMembership(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    __tablename__ = "school_memberships"
    __table_args__ = (UniqueConstraint("school_id", "user_id", name="uq_membership_school_user"),)

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(nullable=False, default="active")

    roles: Mapped[list[MembershipRole]] = relationship(
        back_populates="membership", cascade="all, delete-orphan"
    )


class Role(UUIDPKMixin, TimestampMixin, Base):
    __tablename__ = "roles"

    code: Mapped[str] = mapped_column(unique=True, nullable=False)
    name: Mapped[str] = mapped_column(nullable=False)
    # Roles sembrados por el catálogo (`core/permissions.py`): su código/nombre no se
    # puede editar/archivar desde la UI porque toda la lógica de autorización del
    # backend compara contra estos `code` literales (sección 6); sus permisos sí.
    is_system: Mapped[bool] = mapped_column(nullable=False, default=False)
    # Control de concurrencia optimista al editar la matriz de permisos (sección 6 de
    # 03-USUARIOS-ROLES-Y-SEGURIDAD.md): se incrementa en cada `update_role_permissions`.
    version: Mapped[int] = mapped_column(nullable=False, default=1)


class Permission(UUIDPKMixin, TimestampMixin, Base):
    __tablename__ = "permissions"

    code: Mapped[str] = mapped_column(unique=True, nullable=False)
    description: Mapped[str] = mapped_column(nullable=False)


class RolePermission(UUIDPKMixin, TimestampMixin, Base):
    __tablename__ = "role_permissions"
    __table_args__ = (UniqueConstraint("role_id", "permission_id", name="uq_role_permission"),)

    role_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("roles.id"))
    permission_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("permissions.id")
    )


class MembershipRole(UUIDPKMixin, TimestampMixin, Base):
    __tablename__ = "membership_roles"
    __table_args__ = (
        UniqueConstraint("membership_id", "role_id", name="uq_membership_role"),
    )

    membership_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("school_memberships.id")
    )
    role_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("roles.id"))

    membership: Mapped[SchoolMembership] = relationship(back_populates="roles")
    role: Mapped[Role] = relationship()


class StudentProfile(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    __tablename__ = "student_profiles"
    __table_args__ = (
        UniqueConstraint("school_id", "student_number", name="uq_student_number_per_school"),
    )

    # Nullable: un alumno puede existir en el sistema académico antes de tener cuenta.
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    student_number: Mapped[str] = mapped_column(nullable=False)
    # Identidad propia del alumno, independiente de si ya tiene cuenta: `display_name`
    # vive en `User` y puede no existir todavía (ver comentario arriba).
    first_name: Mapped[str | None] = mapped_column(nullable=True)
    last_name: Mapped[str | None] = mapped_column(nullable=True)
    birth_date: Mapped[date | None] = mapped_column(nullable=True)
    photo_file_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("files.id"), nullable=True
    )
    # Bachillerato que cursa: códigos del catálogo de matrícula del colegio
    # (admissions.models.AdmissionTrack / AdmissionProgram), sin FK por la misma
    # razón que en la ficha de matrícula: una opción desactivada después no debe
    # borrar lo que el alumno cursa. `program_code` es el diplomado o la
    # especialidad, None cuando el tipo de bachillerato no tiene opciones.
    track_code: Mapped[str | None] = mapped_column(nullable=True)
    program_code: Mapped[str | None] = mapped_column(nullable=True)


class GuardianProfile(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Ficha de tutor (Administración > Tutores): mismo criterio que
    `StudentProfile` — existe como contacto independientemente de si ya tiene
    cuenta de acceso (`user_id` nullable), porque la mayoría de tutores nunca
    necesita iniciar sesión, solo que el colegio tenga su teléfono/correo a
    mano."""

    __tablename__ = "guardian_profiles"

    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    full_name: Mapped[str] = mapped_column(nullable=False)
    email: Mapped[str | None] = mapped_column(nullable=True)
    phone: Mapped[str | None] = mapped_column(nullable=True)
    profession: Mapped[str | None] = mapped_column(nullable=True)
    workplace: Mapped[str | None] = mapped_column(nullable=True)
    national_id: Mapped[str | None] = mapped_column(nullable=True)
    address: Mapped[str | None] = mapped_column(nullable=True)
    notes: Mapped[str | None] = mapped_column(nullable=True)
    photo_file_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("files.id"), nullable=True
    )


class GuardianStudentLink(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    __tablename__ = "guardian_student_links"

    # Apunta a GuardianProfile, no a User directamente (ver GuardianProfile más
    # arriba) — un vínculo siempre necesita un perfil, pero el perfil ya no
    # necesita una cuenta de acceso.
    guardian_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("guardian_profiles.id")
    )
    student_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("student_profiles.id")
    )
    relationship_label: Mapped[str] = mapped_column(nullable=False, default="guardian")
    status: Mapped[str] = mapped_column(nullable=False, default="active")
    valid_from: Mapped[date] = mapped_column(nullable=False)
    valid_to: Mapped[date | None] = mapped_column(nullable=True)


class AuditEvent(UUIDPKMixin, Base):
    """Rol de aplicación puede insertar auditoría pero no actualizarla/borrarla
    (sección 11); no se define UPDATE/DELETE en el repositorio de este módulo."""

    __tablename__ = "audit_events"

    school_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id"), nullable=True, index=True
    )
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    action: Mapped[str] = mapped_column(nullable=False)
    target_type: Mapped[str] = mapped_column(nullable=False)
    target_id: Mapped[str] = mapped_column(nullable=False)
    request_id: Mapped[str | None] = mapped_column(nullable=True)
    changes: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
