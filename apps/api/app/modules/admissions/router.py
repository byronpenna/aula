from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.core.deps import (
    CurrentMembership,
    get_current_user,
    require_any_permission,
    require_permission,
)
from app.core.permissions import ADMISSIONS_MANAGE, ENROLLMENT_MANAGE
from app.db.session import get_db
from app.modules.admissions import catalog, enrollment, service
from app.modules.admissions.schemas import (
    AdmissionApprove,
    AdmissionForm,
    AdmissionLinkCreate,
    AdmissionLinkOut,
    AdmissionOut,
    AdmissionPreview,
    AdmissionPreviewOut,
    AdmissionReject,
    AdmissionSummaryOut,
    AdmissionUpdate,
    ApplicationStatus,
    CatalogProgramCreate,
    CatalogProgramUpdate,
    CatalogTrackCreate,
    CatalogTrackOut,
    CatalogTrackUpdate,
    EnrollmentOptionsOut,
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


# ---- Catálogo de bachilleratos ----
# Leerlo basta con admissions:manage (lo usa el formulario interno); cambiarlo
# también, porque es la misma gente que arma la matrícula.


@router.get("/catalog", response_model=list[CatalogTrackOut])
def get_catalog(
    db: Session = Depends(get_db),
    # También con enrollment:manage: Administración > Alumnos lo usa para asignar
    # el bachillerato y la especialidad de cada alumno.
    current: CurrentMembership = Depends(
        require_any_permission(ADMISSIONS_MANAGE, ENROLLMENT_MANAGE)
    ),
) -> list[dict]:
    return catalog.get_catalog(db, current.school_id)


@router.post("/catalog/tracks", response_model=list[CatalogTrackOut])
def create_track(
    payload: CatalogTrackCreate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> list[dict]:
    return catalog.create_track(db, current, user.id, payload, request.state.request_id)


@router.patch("/catalog/tracks/{track_id}", response_model=list[CatalogTrackOut])
def update_track(
    track_id: uuid.UUID,
    payload: CatalogTrackUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> list[dict]:
    return catalog.update_track(db, current, user.id, track_id, payload, request.state.request_id)


@router.post("/catalog/tracks/{track_id}/programs", response_model=list[CatalogTrackOut])
def create_program(
    track_id: uuid.UUID,
    payload: CatalogProgramCreate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> list[dict]:
    return catalog.create_program(
        db, current, user.id, track_id, payload, request.state.request_id
    )


@router.patch("/catalog/programs/{program_id}", response_model=list[CatalogTrackOut])
def update_program(
    program_id: uuid.UUID,
    payload: CatalogProgramUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> list[dict]:
    return catalog.update_program(
        db, current, user.id, program_id, payload, request.state.request_id
    )


@router.get("/enrollment-options", response_model=EnrollmentOptionsOut)
def enrollment_options(
    school_year: int = Query(ge=2000, le=2100),
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> dict:
    """Secciones y planes de pago del año lectivo, para inscribir y cobrar la
    matrícula al aprobar."""
    return enrollment.options(db, current.school_id, school_year)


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


@router.post("/applications/{application_id}/student", response_model=AdmissionOut)
def add_student(
    application_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> dict:
    return service.add_student(db, current, user.id, application_id, request.state.request_id)


@router.post(
    "/applications/{application_id}/approval-preview", response_model=AdmissionPreviewOut
)
def approval_preview(
    application_id: uuid.UUID,
    payload: AdmissionPreview,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> dict:
    """Solo lectura (POST porque recibe el formulario en pantalla)."""
    return service.approval_preview(db, current, application_id, payload)
