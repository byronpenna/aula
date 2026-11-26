from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel
from sqlalchemy import Integer, String, case, cast, func, literal, or_, select
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.errors import UnprocessableError
from app.db.session import get_db
from app.modules.evaluations.models import EvaluationGrade
from app.modules.grading.models import CriterionGrade
from app.modules.identity.models import StudentProfile, User
from app.modules.identity.service import student_display_name
from app.modules.reports.consolidated import (
    criterion_averages,
    delivery_statuses,
    evaluation_averages,
    report_cohort,
    require_report_membership,
)
from app.modules.student_activity.models import StudentActivitySlot
from app.modules.student_activity.router import SLOT_SECONDS

router = APIRouter(prefix="/reports", tags=["reports"])
Signal = Literal["overdue", "late", "low_grade"]
PAGE_SIZE = 25


class FollowupCase(BaseModel):
    student_id: uuid.UUID
    student_number: str
    student_name: str | None
    course_id: uuid.UUID
    course_name: str
    overdue: int
    late: int
    criterion_count: int
    criterion_percent: Decimal | None
    evaluation_count: int
    evaluation_percent: Decimal | None
    active_seconds: int
    signals: list[Signal]


class FollowupOut(BaseModel):
    cases: list[FollowupCase]
    total_cases: int
    students: int
    page: int
    page_size: int = PAGE_SIZE


@router.get("/early-followup", response_model=FollowupOut)
def early_followup(
    response: Response,
    from_date: date,
    through_date: date,
    year_id: uuid.UUID | None = None,
    grade_id: uuid.UUID | None = None,
    course_id: uuid.UUID | None = None,
    overdue_min: Annotated[int, Query(ge=1, le=100)] = 2,
    late_min: Annotated[int, Query(ge=1, le=100)] = 2,
    grade_below: Annotated[Decimal, Query(ge=0, le=100)] = Decimal("70"),
    grade_min_count: Annotated[int, Query(ge=1, le=100)] = 1,
    signal: Signal | None = None,
    page: Annotated[int, Query(ge=1, le=10000)] = 1,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_report_membership),
) -> FollowupOut:
    if not timedelta() <= through_date - from_date < timedelta(days=366):
        raise UnprocessableError("El rango debe abarcar entre 1 y 366 días.")
    response.headers["Cache-Control"] = "no-store"
    school_id = current.school_id
    start = datetime.combine(from_date, time.min, tzinfo=UTC)
    end = datetime.combine(through_date, time.max, tzinfo=UTC)
    cohort = report_cohort(current).subquery()
    key = cast(cohort.c.student_id, String) + literal(":") + cast(cohort.c.course_id, String)
    scope = select(
        key.label("key"),
        cohort.c.student_id,
        cohort.c.course_id,
        cohort.c.course_label,
        cohort.c.enrolled_from,
        cohort.c.enrolled_until,
    ).where(
        cohort.c.course_status == "active",
        cohort.c.year_start <= through_date,
        cohort.c.year_end >= from_date,
        cohort.c.enrolled_from <= through_date,
        or_(cohort.c.enrolled_until.is_(None), cohort.c.enrolled_until >= from_date),
    )
    for name, value in (("year_id", year_id), ("grade_id", grade_id), ("course_id", course_id)):
        if value is not None:
            scope = scope.where(cohort.c[name] == value)
    academic = scope.distinct().cte("followup_scope")
    pairs = (
        select(
            academic.c.key,
            academic.c.student_id,
            academic.c.course_id,
            academic.c.course_label,
        )
        .distinct()
        .cte("followup_pairs")
    )

    statuses = delivery_statuses(academic, school_id, from_date, through_date)
    deliveries = (
        select(
            statuses.c.key,
            func.count().filter(statuses.c.status == "overdue").label("overdue"),
            func.count().filter(statuses.c.status == "late").label("late"),
        )
        .group_by(statuses.c.key)
        .subquery()
    )
    criteria = criterion_averages(
        pairs,
        school_id,
        (CriterionGrade.updated_at >= start, CriterionGrade.updated_at <= end),
    ).subquery()
    evaluations = evaluation_averages(
        pairs,
        school_id,
        (EvaluationGrade.updated_at >= start, EvaluationGrade.updated_at <= end),
    ).subquery()

    overdue = func.coalesce(deliveries.c.overdue, 0)
    late = func.coalesce(deliveries.c.late, 0)
    flags = {
        "overdue": overdue >= overdue_min,
        "late": late >= late_min,
        "low_grade": or_(
            (criteria.c.count >= grade_min_count) & (criteria.c.percent < grade_below),
            (evaluations.c.count >= grade_min_count) & (evaluations.c.percent < grade_below),
        ),
    }
    hits = sum(case((flag, 1), else_=0) for flag in flags.values())
    matched = (
        select(
            pairs.c.student_id,
            pairs.c.course_id,
            pairs.c.course_label,
            overdue.label("overdue"),
            late.label("late"),
            func.coalesce(criteria.c.count, 0).label("criterion_count"),
            criteria.c.percent.label("criterion_percent"),
            func.coalesce(evaluations.c.count, 0).label("evaluation_count"),
            evaluations.c.percent.label("evaluation_percent"),
            *(func.coalesce(flag, False).label(f"flag_{name}") for name, flag in flags.items()),
            cast(hits, Integer).label("hits"),
        )
        .outerjoin(deliveries, deliveries.c.key == pairs.c.key)
        .outerjoin(criteria, criteria.c.key == pairs.c.key)
        .outerjoin(evaluations, evaluations.c.key == pairs.c.key)
        .where(flags[signal] if signal else or_(*flags.values()))
        .cte("followup_alerts")
    )
    count, students = db.execute(
        select(func.count(), func.count(func.distinct(matched.c.student_id)))
    ).one()
    rows = db.execute(
        select(matched, StudentProfile, User.display_name)
        .join(StudentProfile, StudentProfile.id == matched.c.student_id)
        .outerjoin(User, User.id == StudentProfile.user_id)
        .where(StudentProfile.school_id == school_id)
        .order_by(
            matched.c.hits.desc(),
            matched.c.overdue.desc(),
            matched.c.late.desc(),
            StudentProfile.student_number,
            matched.c.student_id,
            matched.c.course_id,
        )
        .offset((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
    ).all()
    student_ids = {row.student_id for row in rows}
    activity = (
        dict(
            db.execute(
                select(StudentActivitySlot.student_id, func.count())
                .where(
                    StudentActivitySlot.school_id == school_id,
                    StudentActivitySlot.student_id.in_(student_ids),
                    StudentActivitySlot.started_at_epoch >= int(start.timestamp()),
                    StudentActivitySlot.started_at_epoch <= int(end.timestamp()),
                )
                .group_by(StudentActivitySlot.student_id)
            )
            .tuples()
            .all()
        )
        if student_ids
        else {}
    )
    cases = []
    for row in rows:
        profile = row[-2]
        signals: list[Signal] = []
        if row.flag_overdue:
            signals.append("overdue")
        if row.flag_late:
            signals.append("late")
        if row.flag_low_grade:
            signals.append("low_grade")
        cases.append(
            FollowupCase(
                student_id=row.student_id,
                student_number=profile.student_number,
                student_name=student_display_name(profile, row[-1]),
                course_id=row.course_id,
                course_name=row.course_label,
                overdue=row.overdue,
                late=row.late,
                criterion_count=row.criterion_count,
                criterion_percent=row.criterion_percent,
                evaluation_count=row.evaluation_count,
                evaluation_percent=row.evaluation_percent,
                active_seconds=activity.get(row.student_id, 0) * SLOT_SECONDS,
                signals=signals,
            )
        )
    return FollowupOut(cases=cases, total_cases=count, students=students, page=page)
