from __future__ import annotations

import uuid
from datetime import date

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, get_current_user, require_permission
from app.core.permissions import CONDUCT_MANAGE, CONDUCT_REPORT, COURSE_READ
from app.db.session import get_db
from app.modules.conduct import service
from app.modules.conduct.schemas import (
    ConductCodeCreate,
    ConductCodeOut,
    ConductCodeUpdate,
    ConductMeasureCreate,
    ConductMeasureOut,
    ConductMeasureUpdate,
    ConductReportCreate,
    ConductReportCreated,
    ConductReportOut,
    ConductReportPage,
    ConductReportResolve,
    ConductReportVoid,
    ReportStatus,
    Severity,
    SeverityCounts,
    StudentConductOut,
)
from app.modules.identity.models import User

router = APIRouter(tags=["conduct"])


# Catálogo: lo lee quien registra faltas (solo activas) y lo edita quien administra.
@router.get("/conduct/codes", response_model=list[ConductCodeOut])
def list_codes(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(CONDUCT_REPORT)),
) -> list:
    return service.list_codes(db, current)


@router.post("/conduct/codes", response_model=ConductCodeOut, status_code=201)
def create_code(
    payload: ConductCodeCreate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(CONDUCT_MANAGE)),
):
    return service.create_code(db, current, user.id, payload, request.state.request_id)


@router.patch("/conduct/codes/{code_id}", response_model=ConductCodeOut)
def update_code(
    code_id: uuid.UUID,
    payload: ConductCodeUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(CONDUCT_MANAGE)),
):
    return service.update_code(db, current, user.id, code_id, payload, request.state.request_id)


@router.get("/conduct/measures", response_model=list[ConductMeasureOut])
def list_measures(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(CONDUCT_MANAGE)),
) -> list:
    return service.list_measures(db, current)


@router.post("/conduct/measures", response_model=ConductMeasureOut, status_code=201)
def create_measure(
    payload: ConductMeasureCreate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(CONDUCT_MANAGE)),
):
    return service.create_measure(db, current, user.id, payload, request.state.request_id)


@router.patch("/conduct/measures/{measure_id}", response_model=ConductMeasureOut)
def update_measure(
    measure_id: uuid.UUID,
    payload: ConductMeasureUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(CONDUCT_MANAGE)),
):
    return service.update_measure(
        db, current, user.id, measure_id, payload, request.state.request_id
    )


# Casos.
@router.post("/students/{student_id}/conduct", response_model=ConductReportCreated, status_code=201)
def create_report(
    student_id: uuid.UUID,
    payload: ConductReportCreate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(CONDUCT_REPORT)),
) -> ConductReportCreated:
    report, escalations = service.create_report(
        db, current, user.id, student_id, payload, request.state.request_id
    )
    rows = service.serialize(db, [report, *escalations])
    return ConductReportCreated(
        report=ConductReportOut(**rows[0]),
        escalations=[ConductReportOut(**row) for row in rows[1:]],
    )


@router.get("/students/{student_id}/conduct", response_model=StudentConductOut)
def get_student_conduct(
    student_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> StudentConductOut:
    counts, rows = service.student_conduct(db, current, user.id, student_id)
    return StudentConductOut(
        counts=SeverityCounts(**counts), reports=[ConductReportOut(**row) for row in rows]
    )


@router.get("/me/conduct", response_model=StudentConductOut)
def get_my_conduct(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> StudentConductOut:
    counts, rows = service.my_conduct(db, current, user.id)
    return StudentConductOut(
        counts=SeverityCounts(**counts), reports=[ConductReportOut(**row) for row in rows]
    )


@router.get("/conduct/reports", response_model=ConductReportPage)
def list_reports(
    course_id: uuid.UUID | None = None,
    student_id: uuid.UUID | None = None,
    severity: Severity | None = None,
    status: ReportStatus | None = None,
    from_date: date | None = None,
    through_date: date | None = None,
    page: int = Query(default=1, ge=1),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(CONDUCT_REPORT)),
) -> ConductReportPage:
    filters = service.ReportFilters(
        course_id=course_id,
        student_id=student_id,
        severity=severity,
        status=status,
        from_date=from_date,
        through_date=through_date,
    )
    rows, total = service.list_reports(db, current, user.id, filters, page)
    return ConductReportPage(
        items=[ConductReportOut(**row) for row in rows],
        total=total,
        page=page,
        page_size=service.PAGE_SIZE,
    )


def _one(db: Session, report) -> ConductReportOut:
    return ConductReportOut(**service.serialize(db, [report])[0])


@router.post("/conduct/reports/{report_id}/resolve", response_model=ConductReportOut)
def resolve_report(
    report_id: uuid.UUID,
    payload: ConductReportResolve,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(CONDUCT_MANAGE)),
) -> ConductReportOut:
    report = service.resolve_report(
        db, current, user.id, report_id, payload, request.state.request_id
    )
    return _one(db, report)


@router.post("/conduct/reports/{report_id}/void", response_model=ConductReportOut)
def void_report(
    report_id: uuid.UUID,
    payload: ConductReportVoid,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(CONDUCT_MANAGE)),
) -> ConductReportOut:
    report = service.void_report(db, current, user.id, report_id, payload, request.state.request_id)
    return _one(db, report)
