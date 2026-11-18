"""Callback OAuth de Google: lo invoca el navegador por una redirección que
Google arma (GET con `code`/`state` en la query), nunca un cliente de esta API
con un JWT propio. Por eso `oauth_router` se monta en `app/main.py` SIN el
prefijo `/api/v1` y sin ningún `Depends` de autenticación — mismo criterio que
`books/router.py::webhook_router` para el webhook de Wompi (ver también
`infra/lib/api-stack.ts`, que debe excluir esta ruta del autorizador de
Cognito a nivel de API Gateway, igual que `/webhooks/{proxy+}`)."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.session import get_db
from app.modules.calendar_sync import service as calendar_sync_service

oauth_router = APIRouter(tags=["google-calendar-oauth"])


@oauth_router.get("/oauth/google/callback", status_code=302)
def google_oauth_callback(
    code: str,
    state: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> RedirectResponse:
    return_to = calendar_sync_service.complete_oauth_callback(db, settings, code, state)
    return RedirectResponse(url=f"{settings.app_base_url}{return_to}", status_code=302)
