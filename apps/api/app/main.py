from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import get_settings
from app.core.errors import register_exception_handlers
from app.core.logging import configure_logging, install_request_logging
from app.modules.academics.bulk_enrollment import router as enrollment_batch_router
from app.modules.academics.router import router as academics_router
from app.modules.admissions.bulk import router as admissions_batch_router
from app.modules.admissions.ocr import router as admissions_ocr_router
from app.modules.admissions.router import public_router as admissions_public_router
from app.modules.admissions.router import router as admissions_router
from app.modules.attendance.router import router as attendance_router
from app.modules.billing.family import router as family_payments_router
from app.modules.billing.router import router as billing_router
from app.modules.books.router import router as books_router
from app.modules.books.router import webhook_router as books_webhook_router
from app.modules.calendar_sync.router import oauth_router as google_oauth_router
from app.modules.conduct.router import router as conduct_router
from app.modules.evaluations.router import router as evaluations_router
from app.modules.files.router import router as files_router
from app.modules.grading.router import router as grading_router
from app.modules.identity.router import router as identity_router
from app.modules.learning.router import router as learning_router
from app.modules.messaging.router import router as messaging_router
from app.modules.notifications.router import router as notifications_router
from app.modules.public_site.router import public_router as public_site_public_router
from app.modules.public_site.router import router as public_site_router
from app.modules.reports.assistant import router as report_assistant_router
from app.modules.reports.consolidated import router as consolidated_reports_router
from app.modules.reports.early_followup import router as early_followup_router
from app.modules.reports.router import router as reports_router
from app.modules.student_activity.router import router as student_activity_router

settings = get_settings()
configure_logging(settings.app_env, settings.log_level)

app = FastAPI(
    title="Aula Virtual API",
    version="0.1.0",
    description="API de Aula Virtual. Ver ARQUITECTURA_AULA_VIRTUAL_CLAUDE.md.",
)

install_request_logging(app)
register_exception_handlers(app)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

api_v1 = "/api/v1"
app.include_router(identity_router, prefix=api_v1)
app.include_router(academics_router, prefix=api_v1)
app.include_router(admissions_router, prefix=api_v1)
app.include_router(admissions_batch_router, prefix=api_v1)
app.include_router(admissions_ocr_router, prefix=api_v1)
app.include_router(attendance_router, prefix=api_v1)
app.include_router(conduct_router, prefix=api_v1)
app.include_router(enrollment_batch_router, prefix=api_v1)
app.include_router(grading_router, prefix=api_v1)
app.include_router(evaluations_router, prefix=api_v1)
app.include_router(learning_router, prefix=api_v1)
app.include_router(messaging_router, prefix=api_v1)
app.include_router(notifications_router, prefix=api_v1)
app.include_router(files_router, prefix=api_v1)
app.include_router(billing_router, prefix=api_v1)
app.include_router(family_payments_router, prefix=api_v1)
app.include_router(books_router, prefix=api_v1)
app.include_router(public_site_router, prefix=api_v1)
app.include_router(student_activity_router, prefix=api_v1)
app.include_router(reports_router, prefix=api_v1)
app.include_router(consolidated_reports_router, prefix=api_v1)
app.include_router(early_followup_router, prefix=api_v1)
app.include_router(report_assistant_router, prefix=api_v1)
# Sin prefijo /api/v1 a propósito: en infra/lib/api-stack.ts esta ruta va sin
# autorizador de Cognito (visitantes anónimos del sitio público).
app.include_router(public_site_public_router)
# Igual criterio: el formulario de matrícula que llenan las familias desde el
# enlace que les manda el colegio (ver admissions/router.py::public_router).
app.include_router(admissions_public_router)
# Igual que arriba: el webhook de Wompi lo llama el servidor de Wompi, no un
# usuario autenticado (ver books/router.py::webhook_router).
app.include_router(books_webhook_router)
# Igual criterio: el callback OAuth de Google lo invoca el navegador por una
# redirección que arma Google, no un cliente con JWT propio (ver
# calendar_sync/router.py::oauth_router).
app.include_router(google_oauth_router)


@app.get("/healthz", tags=["ops"])
def liveness() -> dict:
    """Sin información interna (sección 14): no ejecuta consultas caras."""
    return {"status": "ok"}


@app.get("/readyz", tags=["ops"])
def readiness() -> dict:
    """Chequeo de DB liviano; no correr consultas caras cada pocos segundos."""
    from sqlalchemy import text

    from app.db.session import SessionLocal

    db = SessionLocal()
    try:
        db.execute(text("SELECT 1"))
        return {"status": "ok"}
    finally:
        db.close()
