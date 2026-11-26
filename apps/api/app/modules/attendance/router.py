from __future__ import annotations

import uuid
from datetime import date

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, get_current_user, require_permission
from app.core.permissions import ATTENDANCE_MANAGE, COURSE_READ
from app.db.session import get_db
from app.modules.attendance import service as attendance_service
from app.modules.attendance.schemas import (
    AttendanceForDateOut,
    AttendanceRecordOut,
    AttendanceSessionOut,
    RosterStudentOut,
    StudentAttendanceHistoryItem,
    TakeAttendanceRequest,
)
from app.modules.identity.models import User

router = APIRouter(tags=["attendance"])


@router.get(
    "/courses/{course_id}/attendance/{session_date}", response_model=AttendanceForDateOut
)
def get_attendance_for_date(
    course_id: uuid.UUID,
    session_date: date,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ATTENDANCE_MANAGE)),
) -> AttendanceForDateOut:
    session, roster = attendance_service.get_attendance_for_course_date(
        db, current, user.id, course_id, session_date
    )
    return AttendanceForDateOut(
        session_id=session.id if session else None,
        course_id=course_id,
        session_date=session_date,
        students=[
            RosterStudentOut(
                student_id=item.student_id,
                display_name=item.display_name,
                status=item.record.status if item.record else None,
                justification=item.record.justification if item.record else None,
            )
            for item in roster
        ],
    )


@router.put(
    "/courses/{course_id}/attendance/{session_date}", response_model=AttendanceSessionOut
)
def put_attendance_for_date(
    course_id: uuid.UUID,
    session_date: date,
    payload: TakeAttendanceRequest,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ATTENDANCE_MANAGE)),
) -> AttendanceSessionOut:
    session, records = attendance_service.take_attendance(
        db,
        current,
        user.id,
        course_id,
        session_date,
        [(r.student_id, r.status, r.justification) for r in payload.records],
        request.state.request_id,
    )
    return AttendanceSessionOut(
        id=session.id,
        course_id=session.course_id,
        session_date=session.session_date,
        records=[
            AttendanceRecordOut(
                id=r.id, student_id=r.student_id, status=r.status, justification=r.justification
            )
            for r in records
        ],
    )


@router.get(
    "/students/{student_id}/attendance", response_model=list[StudentAttendanceHistoryItem]
)
def get_student_attendance_history(
    student_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[StudentAttendanceHistoryItem]:
    """Consulta por padre/tutor autorizado, docente vinculado, admin o el propio
    alumno (mismo criterio que `learning.router.list_student_submissions`): el
    control de acceso real vive en el service (`require_student_access`)."""
    history = attendance_service.get_student_attendance_history(
        db, current, user.id, student_id
    )
    return [
        StudentAttendanceHistoryItem(
            session_id=session.id,
            course_id=session.course_id,
            session_date=session.session_date,
            status=record.status,
            justification=record.justification,
            recorded_at=record.updated_at,
        )
        for record, session in history
    ]
