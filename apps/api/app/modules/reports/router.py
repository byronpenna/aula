from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import Date, and_, cast, func, or_, select
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, require_permission
from app.core.errors import ForbiddenError, NotFoundError, UnprocessableError
from app.core.permissions import REPORT_READ
from app.db.session import get_db
from app.modules.academics.models import (
    Course,
    CourseEnrollment,
    Enrollment,
    GradingPeriod,
    Subject,
    SubjectGradeLevel,
)
from app.modules.evaluations.models import Evaluation, EvaluationGrade
from app.modules.grading.models import CriterionGrade, Rubric, RubricCriterion
from app.modules.identity import repository as identity_repo
from app.modules.identity.service import student_display_name
from app.modules.learning.models import Assignment, Submission
from app.modules.learning.service import is_late

router = APIRouter(prefix="/reports", tags=["reports"])
course_name = func.coalesce(Course.name, Subject.name)


class StudentOption(BaseModel):
    id: uuid.UUID
    display_name: str | None
    student_number: str


class GradeRow(BaseModel):
    id: uuid.UUID
    course_id: uuid.UUID
    course_name: str
    period: str | None
    item: str
    kind: Literal["criterion", "evaluation"]
    score: Decimal
    max_score: Decimal


class DeliveryRow(BaseModel):
    id: uuid.UUID
    course_name: str
    title: str
    due_at: datetime
    submitted_at: datetime | None
    status: Literal["on_time", "late", "overdue", "pending"]


class AcademicReport(BaseModel):
    grades: list[GradeRow]
    deliveries: list[DeliveryRow]


def require_school_reports(
    current: CurrentMembership = Depends(require_permission(REPORT_READ)),
) -> CurrentMembership:
    if not {"school_admin", "coordinator"} & current.role_codes:
        raise ForbiddenError("La reportería del colegio requiere acceso administrativo.")
    return current


@router.get("/students", response_model=list[StudentOption])
def report_students(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_school_reports),
) -> list[StudentOption]:
    return [
        StudentOption(
            id=profile.id,
            display_name=student_display_name(profile, name),
            student_number=profile.student_number,
        )
        for profile, name in identity_repo.list_student_profiles(db, current.school_id)
    ]


def _published_grades(db: Session, school_id: uuid.UUID, student_id: uuid.UUID) -> list[GradeRow]:
    criteria = db.execute(
        select(
            CriterionGrade.id,
            Course.id,
            course_name,
            GradingPeriod.name,
            RubricCriterion.name,
            CriterionGrade.score,
            RubricCriterion.max_points,
        )
        .select_from(CriterionGrade)
        .join(Course, Course.id == CriterionGrade.course_id)
        .join(SubjectGradeLevel, SubjectGradeLevel.id == Course.subject_grade_level_id)
        .join(Subject, Subject.id == SubjectGradeLevel.subject_id)
        .join(RubricCriterion, RubricCriterion.id == CriterionGrade.rubric_criterion_id)
        .join(Rubric, Rubric.id == RubricCriterion.rubric_id)
        .join(GradingPeriod, GradingPeriod.id == Rubric.grading_period_id)
        .where(
            CriterionGrade.school_id == school_id,
            Course.school_id == school_id,
            CriterionGrade.student_id == student_id,
            CriterionGrade.status == "published",
            RubricCriterion.status == "active",
        )
        .order_by(GradingPeriod.starts_on.desc(), course_name, RubricCriterion.sort_order)
    )
    evaluations = db.execute(
        select(
            EvaluationGrade.id,
            Course.id,
            course_name,
            GradingPeriod.name,
            Evaluation.title,
            EvaluationGrade.score,
        )
        .select_from(EvaluationGrade)
        .join(Evaluation, Evaluation.id == EvaluationGrade.evaluation_id)
        .join(Course, Course.id == Evaluation.course_id)
        .join(SubjectGradeLevel, SubjectGradeLevel.id == Course.subject_grade_level_id)
        .join(Subject, Subject.id == SubjectGradeLevel.subject_id)
        .outerjoin(GradingPeriod, GradingPeriod.id == Evaluation.grading_period_id)
        .where(
            EvaluationGrade.school_id == school_id,
            Course.school_id == school_id,
            EvaluationGrade.student_id == student_id,
            EvaluationGrade.status == "published",
            Evaluation.status == "published",
        )
        .order_by(GradingPeriod.starts_on.desc().nulls_last(), course_name, Evaluation.title)
    )
    return [
        GradeRow(
            id=row_id,
            course_id=course_id,
            course_name=name,
            period=period,
            item=item,
            kind="criterion",
            score=score,
            max_score=maximum,
        )
        for row_id, course_id, name, period, item, score, maximum in criteria
    ] + [
        GradeRow(
            id=row_id,
            course_id=course_id,
            course_name=name,
            period=period,
            item=item,
            kind="evaluation",
            score=score,
            max_score=Decimal("10"),
        )
        for row_id, course_id, name, period, item, score in evaluations
    ]


def _deliveries(
    db: Session,
    school_id: uuid.UUID,
    student_id: uuid.UUID,
    start: date,
    end: date,
) -> list[DeliveryRow]:
    due_date = cast(func.timezone("UTC", Assignment.due_at), Date)
    rows = db.execute(
        select(Assignment, Submission, course_name)
        .join(Course, Course.id == Assignment.course_id)
        .join(SubjectGradeLevel, SubjectGradeLevel.id == Course.subject_grade_level_id)
        .join(Subject, Subject.id == SubjectGradeLevel.subject_id)
        .join(CourseEnrollment, CourseEnrollment.course_id == Course.id)
        .join(Enrollment, Enrollment.id == CourseEnrollment.enrollment_id)
        .outerjoin(
            Submission,
            and_(
                Submission.assignment_id == Assignment.id,
                Submission.student_id == student_id,
                Submission.school_id == school_id,
            ),
        )
        .where(
            Assignment.school_id == school_id,
            Course.school_id == school_id,
            CourseEnrollment.school_id == school_id,
            CourseEnrollment.student_id == student_id,
            CourseEnrollment.status == "active",
            Assignment.status == "published",
            Assignment.due_at >= datetime.combine(start, time.min, tzinfo=UTC),
            Assignment.due_at <= datetime.combine(end, time.max, tzinfo=UTC),
            due_date >= Enrollment.starts_on,
            or_(Enrollment.ends_on.is_(None), due_date <= Enrollment.ends_on),
        )
        .order_by(Assignment.due_at.desc(), Assignment.id)
    )
    now = datetime.now(UTC)
    deliveries = []
    for assignment, submission, name in rows:
        submitted_at = submission.submitted_at if submission else None
        if submission is not None and submitted_at is not None:
            status = "late" if is_late(assignment, submission) else "on_time"
        else:
            status = "overdue" if assignment.due_at < now else "pending"
        deliveries.append(
            DeliveryRow(
                id=assignment.id,
                course_name=name,
                title=assignment.title,
                due_at=assignment.due_at,
                submitted_at=submitted_at,
                status=status,
            )
        )
    return deliveries


@router.get("/students/{student_id}/academic", response_model=AcademicReport)
def read_academic_report(
    student_id: uuid.UUID,
    from_date: date,
    through_date: date,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_school_reports),
) -> AcademicReport:
    if not timedelta() <= through_date - from_date < timedelta(days=366):
        raise UnprocessableError("El rango debe abarcar entre 1 y 366 días.")
    profile = identity_repo.get_student_profile(db, student_id)
    if profile is None or profile.school_id != current.school_id:
        raise NotFoundError("No se encontró el perfil estudiantil.")
    return AcademicReport(
        grades=_published_grades(db, current.school_id, student_id),
        deliveries=_deliveries(db, current.school_id, student_id, from_date, through_date),
    )
