"""Cliente REST mínimo contra Google OAuth2 y la Google Calendar API v3.

Sin SDK (`google-api-python-client`): llamadas directas con `httpx` (ya es
dependencia del backend, ver `core/security.py::_jwks_client` para el mismo
estilo de uso síncrono). Más liviano y más amigable con cold start de Lambda
que el SDK completo de Google, que trae su propio motor de descubrimiento de
API que no usamos (aquí solo se llaman 5-6 endpoints fijos).

Todas las funciones son síncronas (bloqueantes): el resto del backend usa
`def` en vez de `async def` en los endpoints que tocan DB/I/O externo (sección
4 del documento de arquitectura), este módulo sigue el mismo criterio.
"""

from __future__ import annotations

from datetime import date
from typing import Any

import httpx

from app.core.config import Settings
from app.core.errors import UnprocessableError

_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
_TOKEN_URL = "https://oauth2.googleapis.com/token"
_REVOKE_URL = "https://oauth2.googleapis.com/revoke"
_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
_CALENDAR_API = "https://www.googleapis.com/calendar/v3"
_SCOPE = "openid email https://www.googleapis.com/auth/calendar"
_TIMEOUT = 10.0


def build_authorize_url(settings: Settings, state: str) -> str:
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": settings.google_redirect_uri,
        "response_type": "code",
        "access_type": "offline",
        "prompt": "consent",
        "scope": _SCOPE,
        "state": state,
    }
    query = httpx.QueryParams(params)
    return f"{_AUTHORIZE_URL}?{query}"


def _raise_for_google_error(response: httpx.Response, action: str) -> None:
    try:
        response.raise_for_status()
    except httpx.HTTPStatusError as exc:
        raise UnprocessableError(
            f"Google Calendar rechazó la solicitud ({action}): {response.text[:200]}"
        ) from exc


def exchange_code(settings: Settings, code: str) -> dict[str, Any]:
    """Intercambia el `code` del callback por un access/refresh token. Google solo
    manda `refresh_token` la primera vez que el usuario consiente (o si se pide
    `prompt=consent` explícitamente, como aquí) — si faltara en una reconexión,
    el caller debe conservar el refresh_token anterior en vez de sobreescribirlo
    con uno vacío (ver calendar_sync/service.py::complete_oauth_callback)."""
    response = httpx.post(
        _TOKEN_URL,
        data={
            "code": code,
            "client_id": settings.google_client_id,
            "client_secret": settings.google_client_secret,
            "redirect_uri": settings.google_redirect_uri,
            "grant_type": "authorization_code",
        },
        timeout=_TIMEOUT,
    )
    _raise_for_google_error(response, "intercambio de código")
    return response.json()


def refresh_access_token(settings: Settings, refresh_token: str) -> dict[str, Any]:
    response = httpx.post(
        _TOKEN_URL,
        data={
            "refresh_token": refresh_token,
            "client_id": settings.google_client_id,
            "client_secret": settings.google_client_secret,
            "grant_type": "refresh_token",
        },
        timeout=_TIMEOUT,
    )
    _raise_for_google_error(response, "renovación de token")
    return response.json()


def revoke_token(token: str) -> None:
    """Best-effort: se llama al desconectar la cuenta, después de ya haber
    borrado los calendarios secundarios. Si Google ya invalidó el token por su
    cuenta, falla con 400 — no es un error que deba impedir desconectar
    localmente, así que el caller ignora cualquier excepción de esta función."""
    httpx.post(_REVOKE_URL, params={"token": token}, timeout=_TIMEOUT)


def get_userinfo_email(access_token: str) -> str:
    response = httpx.get(
        _USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"}, timeout=_TIMEOUT
    )
    _raise_for_google_error(response, "obtener la cuenta conectada")
    return response.json()["email"]


def create_calendar(access_token: str, summary: str) -> str:
    response = httpx.post(
        f"{_CALENDAR_API}/calendars",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"summary": summary},
        timeout=_TIMEOUT,
    )
    _raise_for_google_error(response, "crear calendario")
    return response.json()["id"]


def delete_calendar(access_token: str, calendar_id: str) -> None:
    """Best-effort: 404/410 significa que ya no existe (el usuario pudo haberlo
    borrado a mano desde Google), no es un error — cualquier otro código sí se
    propaga."""
    response = httpx.delete(
        f"{_CALENDAR_API}/calendars/{calendar_id}",
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=_TIMEOUT,
    )
    if response.status_code in (404, 410):
        return
    _raise_for_google_error(response, "borrar calendario")


def insert_event(access_token: str, calendar_id: str, event: dict[str, Any]) -> None:
    response = httpx.post(
        f"{_CALENDAR_API}/calendars/{calendar_id}/events",
        headers={"Authorization": f"Bearer {access_token}"},
        json=event,
        timeout=_TIMEOUT,
    )
    _raise_for_google_error(response, "crear evento")


def weekly_recurrence_until(end_date: date) -> str:
    """`UNTIL` de un RRULE semanal: fecha/hora en UTC, formato `YYYYMMDDTHHMMSSZ`
    (sección 3.3.10 RFC 5545). Un día después de `end_date` a las 23:59:59 para
    incluir completo el último día de clases del curso."""
    return f"{end_date.strftime('%Y%m%d')}T235959Z"
