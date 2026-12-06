from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, get_current_user, require_permission
from app.core.permissions import ADMISSIONS_MANAGE
from app.db.session import get_db
from app.modules.admissions import service
from app.modules.admissions.schemas import (
    AdmissionApprove,
    AdmissionForm,
    AdmissionLinkCreate,
    AdmissionLinkOut,
    AdmissionOut,
    AdmissionReject,
    AdmissionSummaryOut,
    AdmissionUpdate,
    ApplicationStatus,
    InternalAdmissionCreate,
    PublicAdmissionCreated,
    PublicAdmissionLinkOut,
)
from app.modules.identity.models import User

router = APIRouter(prefix="/admissions", tags=["admissions"])

# Sin autenticación a propósito, igual que /public/news (public_site/router.py):
# montado fuera de /api/v1 y con su propia ruta sin autorizador en
# infra/lib/api-stack.ts. Solo permite leer el nombre del colegio y ENVIAR una
# solicitud; nunca leer solicitudes. El token del enlace es la autorización.
public_router = APIRouter(prefix="/public/admissions", tags=["admissions-public"])


@public_router.get("/{token}", response_model=PublicAdmissionLinkOut)
def public_link(token: str, db: Session = Depends(get_db)) -> dict:
    return service.get_public_link(db, token)


@public_router.post("/{token}", response_model=PublicAdmissionCreated)
def public_submit(token: str, payload: AdmissionForm, db: Session = Depends(get_db)) -> dict:
    return service.submit_public(db, token, payload)


@router.get("/links", response_model=list[AdmissionLinkOut])
def list_links(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> list[dict]:
    return service.list_links(db, current)


@router.post("/links", response_model=AdmissionLinkOut)
def create_link(
    payload: AdmissionLinkCreate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> dict:
    return service.create_link(db, current, user.id, payload, request.state.request_id)


@router.post("/links/{link_id}/revoke", response_model=AdmissionLinkOut)
def revoke_link(
    link_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> dict:
    return service.revoke_link(db, current, user.id, link_id, request.state.request_id)


@router.get("/applications", response_model=list[AdmissionSummaryOut])
def list_applications(
    status: ApplicationStatus | None = Query(default=None),
    school_year: int | None = Query(default=None),
    q: str | None = Query(default=None, max_length=120),
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
):
    return service.list_applications(db, current, status=status, school_year=school_year, q=q)


@router.post("/applications", response_model=AdmissionOut)
def create_internal(
    payload: InternalAdmissionCreate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> dict:
    application = service.create_internal(db, current, user.id, payload, request.state.request_id)
    return service.get_application(db, current, application.id)


@router.get("/applications/{application_id}", response_model=AdmissionOut)
def get_application(
    application_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> dict:
    return service.get_application(db, current, application_id)


@router.put("/applications/{application_id}", response_model=AdmissionOut)
def update_application(
    application_id: uuid.UUID,
    payload: AdmissionUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> dict:
    return service.update_application(
        db, current, user.id, application_id, payload, request.state.request_id
    )


@router.post("/applications/{application_id}/approve", response_model=AdmissionOut)
def approve(
    application_id: uuid.UUID,
    payload: AdmissionApprove,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> dict:
    return service.approve(db, current, user.id, application_id, payload, request.state.request_id)


@router.post("/applications/{application_id}/reject", response_model=AdmissionOut)
def reject(
    application_id: uuid.UUID,
    payload: AdmissionReject,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> dict:
    return service.reject(db, current, user.id, application_id, payload, request.state.request_id)
