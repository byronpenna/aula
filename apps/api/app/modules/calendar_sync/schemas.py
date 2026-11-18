from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel


class GoogleCalendarConnectRequest(BaseModel):
    # Ruta relativa del frontend a la que volver tras el consentimiento (ej.
    # "/courses/<id>?tab=calendario"); se valida en el service (anti open-redirect,
    # ver calendar_sync/service.py::_safe_return_to).
    return_to: str | None = None


class GoogleCalendarAuthorizeOut(BaseModel):
    authorize_url: str


class GoogleCalendarStatusOut(BaseModel):
    connected: bool
    google_email: str | None = None


class CourseGoogleSyncOut(BaseModel):
    google_connected: bool
    synced: bool
    synced_at: datetime | None = None
