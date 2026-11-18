from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, SchoolScopedMixin, TimestampMixin, UUIDPKMixin


class GoogleCalendarConnection(UUIDPKMixin, TimestampMixin, Base):
    """Cuenta de Google conectada por un usuario (sección nueva: sync con Google
    Calendar). Sin `SchoolScopedMixin` a propósito, igual criterio que `User`
    (`identity/models.py`): la cuenta de Google de una persona no es un concepto
    de colegio, es una sola por usuario sin importar en cuántos colegios tenga
    membresía. `access_token`/`refresh_token` se guardan cifrados (ver
    `calendar_sync/crypto.py`), nunca en texto plano."""

    __tablename__ = "google_calendar_connections"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False, unique=True
    )
    google_email: Mapped[str] = mapped_column(nullable=False)
    access_token: Mapped[str] = mapped_column(nullable=False)
    refresh_token: Mapped[str] = mapped_column(nullable=False)
    token_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    scope: Mapped[str] = mapped_column(nullable=False)


class CourseGoogleSync(UUIDPKMixin, TimestampMixin, SchoolScopedMixin, Base):
    """Un curso sincronizado por un usuario puntual hacia un calendario
    secundario dedicado en su Google (sección nueva). Sin tabla de mapeo
    evento-por-evento: cada "Sincronizar" reconstruye `google_calendar_id`
    desde cero (ver calendar_sync/service.py::sync_course), así que solo hace
    falta recordar cuál es el calendario secundario vigente. "Desincronizar"
    borra ese calendario en Google y esta fila."""

    __tablename__ = "course_google_syncs"
    __table_args__ = (UniqueConstraint("user_id", "course_id", name="uq_course_google_sync"),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False, index=True
    )
    course_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("courses.id"), nullable=False, index=True
    )
    google_calendar_id: Mapped[str] = mapped_column(nullable=False)
    synced_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class GoogleOAuthState(TimestampMixin, Base):
    """Token anti-CSRF de un solo uso para el flujo OAuth (sección nueva): el
    `state` mismo es la PK (string random de `secrets.token_urlsafe`), no un
    JWT firmado — más simple, y el callback de Google no trae ninguna
    credencial propia de esta app con la que validar una firma. Se borra al
    consumirse (`calendar_sync/service.py::consume_oauth_state`) o se trata
    como inválido si `created_at` tiene más de
    `OAUTH_STATE_TTL_SECONDS` (ver mismo service); nunca se barre activamente,
    el volumen es demasiado bajo para justificarlo."""

    __tablename__ = "google_oauth_states"

    state: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    return_to: Mapped[str] = mapped_column(nullable=False)
