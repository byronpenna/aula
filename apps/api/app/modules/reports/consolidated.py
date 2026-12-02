from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import Date, String, and_, case, cast, extract, func, literal, or_, select
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, get_current_membership
from app.core.errors import ForbiddenError, UnprocessableError
from app.core.permissions import REPORT_READ
from app.db.session import get_db
from app.modules.academics.models import (
    AcademicYear,
    Course,
    CourseEnrollment,
    CourseTeacher,
    Enrollment,
    GradeLevel,
    Section,
    Subject,
    SubjectGradeLevel,
)
from app.modules.attendance.models import AttendanceRecord, AttendanceSession
from app.modules.billing.models import StudentInstallment, StudentPaymentPlan
from app.modules.books.models import Book
from app.modules.evaluations.models import Evaluation, EvaluationGrade
from app.modules.grading.models import CriterionGrade, RubricCriterion
from app.modules.learning.models import Assignment, Submission
from app.modules.student_activity.models import StudentActivitySlot
from app.modules.student_activity.router import SLOT_SECONDS

router = APIRouter(prefix="/reports", tags=["reports"])
GroupBy = Literal["year", "grade", "course"]
TOTAL = "total"


class FilterOption(BaseModel):
    id: uuid.UUID
    label: str


class ReportFilters(BaseModel):
    years: list[FilterOption]
    grades: list[FilterOption]
    courses: list[FilterOption]


class BookTotal(BaseModel):
    id: uuid.UUID
    title: str
    seconds: int


class ReportTotals(BaseModel):
    key: str
    label: str
    students: int = 0
    active_seconds: int = 0
    reading_seconds: int = 0
    books: list[BookTotal] = Field(default_factory=list)
    criterion_count: int = 0
    criterion_percent: Decimal | None = None
    evaluation_count: int = 0
    evaluation_percent: Decimal | None = None
    on_time: int = 0
    late: int = 0
    overdue: int = 0
    pending: int = 0
    outstanding_amount: Decimal = Decimal("0.00")
    overdue_amount: Decimal = Decimal("0.00")
    overdue_student_months: int = 0
    attendance_present: int = 0
    attendance_absent: int = 0
    attendance_late: int = 0
    attendance_justified: int = 0


class ConsolidatedReport(BaseModel):
    total: ReportTotals
    groups: list[ReportTotals]


def require_report_membership(
    current: CurrentMembership = Depends(get_current_membership),
) -> CurrentMembership:
    if (
        "school_admin" in current.role_codes
        and REPORT_READ in current.permission_codes
        or "teacher" in current.role_codes
    ):
        return current
    raise ForbiddenError("No tienes acceso a la reportería consolidada.")


def report_cohort(current: CurrentMembership):
    school_id = current.school_id
    course_link = and_(
        CourseEnrollment.enrollment_id == Enrollment.id,
        CourseEnrollment.student_id == Enrollment.student_id,
        CourseEnrollment.school_id == school_id,
        CourseEnrollment.status == "active",
    )
    course_label = (
        func.coalesce(Course.name, Subject.name)
        + literal(" · ")
        + Section.name
        + literal(" · ")
        + AcademicYear.label
    )
    statement = (
        select(
            Enrollment.student_id.label("student_id"),
            Enrollment.starts_on.label("enrolled_from"),
            Enrollment.ends_on.label("enrolled_until"),
            AcademicYear.id.label("year_id"),
            AcademicYear.label.label("year_label"),
            AcademicYear.starts_on.label("year_start"),
            AcademicYear.ends_on.label("year_end"),
            GradeLevel.id.label("grade_id"),
            GradeLevel.name.label("grade_label"),
            Course.id.label("course_id"),
            Course.status.label("course_status"),
            course_label.label("course_label"),
        )
        .select_from(Enrollment)
        .join(AcademicYear, AcademicYear.id == Enrollment.academic_year_id)
        .join(Section, Section.id == Enrollment.section_id)
        .join(GradeLevel, GradeLevel.id == Section.grade_level_id)
        .outerjoin(CourseEnrollment, course_link)
        .outerjoin(
            Course,
            and_(
                Course.id == CourseEnrollment.course_id,
                Course.school_id == school_id,
                Course.academic_year_id == AcademicYear.id,
            ),
        )
        .outerjoin(SubjectGradeLevel, SubjectGradeLevel.id == Course.subject_grade_level_id)
        .outerjoin(Subject, Subject.id == SubjectGradeLevel.subject_id)
        .where(Enrollment.school_id == school_id, Enrollment.status == "active")
    )
    if "school_admin" not in current.role_codes or REPORT_READ not in current.permission_codes:
        statement = statement.join(
            CourseTeacher,
            and_(
                CourseTeacher.course_id == Course.id,
                CourseTeacher.school_id == school_id,
                CourseTeacher.teacher_user_id == current.membership.user_id,
                CourseTeacher.status == "active",
            ),
        ).where(Course.status != "archived")
    return statement


@router.get("/consolidated/filters", response_model=ReportFilters)
def consolidated_filters(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_report_membership),
) -> ReportFilters:
    cohort = report_cohort(current).subquery()

    def options(key: str) -> list[FilterOption]:
        id_column, label_column = cohort.c[f"{key}_id"], cohort.c[f"{key}_label"]
        return [
            FilterOption(id=row_id, label=label)
            for row_id, label in db.execute(
                select(id_column, label_column)
                .where(id_column.is_not(None))
                .distinct()
                .order_by(label_column, id_column)
            )
        ]

    return ReportFilters(years=options("year"), grades=options("grade"), courses=options("course"))


def _members(base, group_by: GroupBy):
    columns = (
        base.c.student_id,
        base.c.year_id,
        base.c.year_start,
        base.c.year_end,
        base.c.course_id,
        base.c.enrolled_from,
        base.c.enrolled_until,
    )
    group_key = base.c[f"{group_by}_id"]
    return (
        select(
            cast(group_key, String).label("key"),
            base.c[f"{group_by}_label"].label("label"),
            *columns,
        )
        .where(group_key.is_not(None))
        .union_all(select(literal(TOTAL), literal("Total consolidado"), *columns))
        .cte("report_members")
    )


def _activity_totals(db, members, school_id, start, end, totals):
    activity = StudentActivitySlot
    start_epoch = int(datetime.combine(start, time.min, tzinfo=UTC).timestamp())
    end_epoch = int(datetime.combine(end, time.min, tzinfo=UTC).timestamp()) + 86400
    # Distinct slots avoid double counting across courses or overlapping school years.
    slots = (
        select(members.c.key, activity.student_id, activity.started_at_epoch, activity.book_id)
        .join(
            activity,
            and_(
                activity.student_id == members.c.student_id,
                activity.school_id == school_id,
                activity.started_at_epoch >= start_epoch,
                activity.started_at_epoch < end_epoch,
                activity.started_at_epoch >= extract("epoch", members.c.year_start),
                activity.started_at_epoch < extract("epoch", members.c.year_end) + 86400,
            ),
        )
        .distinct()
        .subquery()
    )
    for key, book_id, title, count in db.execute(
        select(slots.c.key, slots.c.book_id, Book.title, func.count())
        .outerjoin(Book, Book.id == slots.c.book_id)
        .group_by(slots.c.key, slots.c.book_id, Book.title)
        .order_by(func.count().desc(), Book.title, slots.c.book_id)
    ):
        seconds = count * SLOT_SECONDS
        totals[key].active_seconds += seconds
        if book_id is not None:
            totals[key].reading_seconds += seconds
            totals[key].books.append(BookTotal(id=book_id, title=title, seconds=seconds))


def criterion_averages(db_scope, school_id, date_filters=()):
    return (
        select(
            db_scope.c.key,
            func.count().label("count"),
            func.round(func.avg(CriterionGrade.score / RubricCriterion.max_points) * 100, 2).label(
                "percent"
            ),
        )
        .join(
            CriterionGrade,
            and_(
                CriterionGrade.student_id == db_scope.c.student_id,
                CriterionGrade.course_id == db_scope.c.course_id,
                CriterionGrade.school_id == school_id,
                CriterionGrade.status == "published",
            ),
        )
        .join(RubricCriterion, RubricCriterion.id == CriterionGrade.rubric_criterion_id)
        .where(RubricCriterion.status == "active", RubricCriterion.max_points > 0, *date_filters)
        .group_by(db_scope.c.key)
    )


def evaluation_averages(db_scope, school_id, date_filters=()):
    return (
        select(
            db_scope.c.key,
            func.count().label("count"),
            func.round(func.avg(EvaluationGrade.score) * 10, 2).label("percent"),
        )
        .join(
            EvaluationGrade,
            and_(
                EvaluationGrade.student_id == db_scope.c.student_id,
                EvaluationGrade.course_id == db_scope.c.course_id,
                EvaluationGrade.school_id == school_id,
                EvaluationGrade.status == "published",
            ),
        )
        .join(Evaluation, Evaluation.id == EvaluationGrade.evaluation_id)
        .where(Evaluation.status == "published", *date_filters)
        .group_by(db_scope.c.key)
    )


def _grade_totals(db, academic, school_id, totals):
    academic = (
        select(academic.c.key, academic.c.student_id, academic.c.course_id).distinct().subquery()
    )
    for key, count, percent in db.execute(criterion_averages(academic, school_id)):
        totals[key].criterion_count = count
        totals[key].criterion_percent = percent
    for key, count, percent in db.execute(evaluation_averages(academic, school_id)):
        totals[key].evaluation_count = count
        totals[key].evaluation_percent = percent


def delivery_statuses(academic, school_id, start, end):
    due_date = cast(func.timezone("UTC", Assignment.due_at), Date)
    status = case(
        (Submission.submitted_at <= Assignment.due_at, "on_time"),
        (Submission.submitted_at.is_not(None), "late"),
        (Assignment.due_at < datetime.now(UTC), "overdue"),
        else_="pending",
    ).label("status")
    return (
        select(academic.c.key, Assignment.id, academic.c.student_id, status)
        .join(
            Assignment,
            and_(Assignment.course_id == academic.c.course_id, Assignment.school_id == school_id),
        )
        .outerjoin(
            Submission,
            and_(
                Submission.assignment_id == Assignment.id,
                Submission.student_id == academic.c.student_id,
                Submission.school_id == school_id,
            ),
        )
        .where(
            Assignment.status == "published",
            Assignment.due_at >= datetime.combine(start, time.min, tzinfo=UTC),
            Assignment.due_at <= datetime.combine(end, time.max, tzinfo=UTC),
            due_date >= academic.c.enrolled_from,
            or_(academic.c.enrolled_until.is_(None), due_date <= academic.c.enrolled_until),
        )
        .distinct()
        .subquery()
    )


def _delivery_totals(db, academic, school_id, start, end, totals):
    deliveries = delivery_statuses(academic, school_id, start, end)
    for key, state, count in db.execute(
        select(deliveries.c.key, deliveries.c.status, func.count()).group_by(
            deliveries.c.key, deliveries.c.status
        )
    ):
        setattr(totals[key], state, count)


def attendance_statuses(academic, school_id, start, end):
    return (
        select(academic.c.key, AttendanceRecord.id, AttendanceRecord.status)
        .join(
            AttendanceSession,
            and_(
                AttendanceSession.course_id == academic.c.course_id,
                AttendanceSession.school_id == school_id,
                AttendanceSession.session_date >= start,
                AttendanceSession.session_date <= end,
                AttendanceSession.session_date >= academic.c.enrolled_from,
                or_(
                    academic.c.enrolled_until.is_(None),
                    AttendanceSession.session_date <= academic.c.enrolled_until,
                ),
            ),
        )
        .join(
            AttendanceRecord,
            and_(
                AttendanceRecord.session_id == AttendanceSession.id,
                AttendanceRecord.student_id == academic.c.student_id,
                AttendanceRecord.school_id == school_id,
            ),
        )
        .distinct()
        .subquery()
    )


_ATTENDANCE_FIELD_BY_STATUS = {
    "present": "attendance_present",
    "absent": "attendance_absent",
    "late": "attendance_late",
    "justified": "attendance_justified",
}


def _attendance_totals(db, academic, school_id, start, end, totals):
    records = attendance_statuses(academic, school_id, start, end)
    for key, status, count in db.execute(
        select(records.c.key, records.c.status, func.count()).group_by(
            records.c.key, records.c.status
        )
    ):
        field = _ATTENDANCE_FIELD_BY_STATUS.get(status)
        if field:
            setattr(totals[key], field, count)


def _payment_totals(db, members, school_id, totals):
    billed = select(members.c.key, members.c.student_id, members.c.year_id).distinct().subquery()
    installment = StudentInstallment
    overdue = installment.due_date < date.today()
    is_overdue = case((overdue, installment.amount), else_=0)
    unpaid = (
        select(
            billed.c.key,
            billed.c.student_id,
            installment.amount,
            is_overdue.label("overdue_amount"),
            case((overdue, func.date_trunc("month", installment.due_date))).label("overdue_month"),
        )
        .join(
            StudentPaymentPlan,
            and_(
                StudentPaymentPlan.student_id == billed.c.student_id,
                StudentPaymentPlan.academic_year_id == billed.c.year_id,
                StudentPaymentPlan.school_id == school_id,
                StudentPaymentPlan.status == "active",
            ),
        )
        .join(installment, installment.student_payment_plan_id == StudentPaymentPlan.id)
        .where(installment.school_id == school_id, installment.status != "paid")
        .subquery()
    )
    per_student = (
        select(
            unpaid.c.key,
            func.sum(unpaid.c.amount).label("amount"),
            func.sum(unpaid.c.overdue_amount).label("overdue"),
            func.count(func.distinct(unpaid.c.overdue_month)).label("months"),
        )
        .group_by(unpaid.c.key, unpaid.c.student_id)
        .subquery()
    )
    for key, amount, overdue_amount, months in db.execute(
        select(
            per_student.c.key,
            func.sum(per_student.c.amount),
            func.sum(per_student.c.overdue),
            func.sum(per_student.c.months),
        ).group_by(per_student.c.key)
    ):
        totals[key].outstanding_amount = amount
        totals[key].overdue_amount = overdue_amount
        totals[key].overdue_student_months = int(months)


def _filtered_members(current, group_by: GroupBy, year_id, grade_id, course_id):
    candidates = report_cohort(current).subquery()
    selection = select(candidates)
    for name, value in (("year_id", year_id), ("grade_id", grade_id), ("course_id", course_id)):
        if value is not None:
            selection = selection.where(candidates.c[name] == value)
    return _members(selection.cte("selected_cohort"), group_by)


@router.get("/consolidated", response_model=ConsolidatedReport)
def consolidated_report(
    from_date: date,
    through_date: date,
    group_by: GroupBy = "grade",
    year_id: uuid.UUID | None = None,
    grade_id: uuid.UUID | None = None,
    course_id: uuid.UUID | None = None,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_report_membership),
) -> ConsolidatedReport:
    if not timedelta() <= through_date - from_date < timedelta(days=366):
        raise UnprocessableError("El rango debe abarcar entre 1 y 366 días.")

    members = _filtered_members(current, group_by, year_id, grade_id, course_id)
    total = ReportTotals(key=TOTAL, label="Total consolidado")
    totals = {TOTAL: total}
    for key, label, students in db.execute(
        select(members.c.key, members.c.label, func.count(func.distinct(members.c.student_id)))
        .group_by(members.c.key, members.c.label)
        .order_by(members.c.label, members.c.key)
    ):
        totals[key] = ReportTotals(key=key, label=label, students=students)

    if totals[TOTAL].students:
        academic = (
            select(
                members.c.key,
                members.c.student_id,
                members.c.course_id,
                members.c.enrolled_from,
                members.c.enrolled_until,
            )
            .where(members.c.course_id.is_not(None))
            .distinct()
            .cte("academic_scope")
        )
        school_id = current.school_id
        _activity_totals(db, members, school_id, from_date, through_date, totals)
        _grade_totals(db, academic, school_id, totals)
        _delivery_totals(db, academic, school_id, from_date, through_date, totals)
        _attendance_totals(db, academic, school_id, from_date, through_date, totals)
        _payment_totals(db, members, school_id, totals)

    return ConsolidatedReport(total=totals.pop(TOTAL), groups=list(totals.values()))


Interval = Literal["auto", "week", "month"]
MAX_SERIES_POINTS = 26


class SeriesPoint(BaseModel):
    start: date
    end: date
    active_seconds: int = 0
    on_time: int = 0
    late: int = 0
    overdue: int = 0
    pending: int = 0
    attendance_present: int = 0
    attendance_absent: int = 0
    attendance_late: int = 0
    attendance_justified: int = 0


class ConsolidatedSeries(BaseModel):
    interval: Literal["week", "month"]
    points: list[SeriesPoint]


def _buckets(start: date, end: date, interval: Literal["week", "month"]):
    """Intervalos consecutivos que cubren [start, end]; el primero y el último se
    recortan al rango pedido (semanas de lunes a domingo, meses calendario)."""
    if interval == "week":
        cursor = start - timedelta(days=start.weekday())
    else:
        cursor = start.replace(day=1)
    while cursor <= end:
        if interval == "week":
            following = cursor + timedelta(days=7)
        else:
            following = (cursor.replace(day=28) + timedelta(days=4)).replace(day=1)
        yield max(cursor, start), min(following - timedelta(days=1), end)
        cursor = following


@router.get("/consolidated/series", response_model=ConsolidatedSeries)
def consolidated_series(
    from_date: date,
    through_date: date,
    interval: Interval = "auto",
    year_id: uuid.UUID | None = None,
    grade_id: uuid.UUID | None = None,
    course_id: uuid.UUID | None = None,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_report_membership),
) -> ConsolidatedSeries:
    """Tendencia del total consolidado por semana o mes: tiempo activo, entregas
    por vencimiento y asistencia. Usa los mismos cálculos que /consolidated para
    que la suma de los intervalos coincida con el total del período. Notas y
    saldos no se incluyen: no dependen del rango de fechas."""
    if not timedelta() <= through_date - from_date < timedelta(days=366):
        raise UnprocessableError("El rango debe abarcar entre 1 y 366 días.")
    chosen: Literal["week", "month"]
    if interval == "auto":
        chosen = "week" if (through_date - from_date).days < 92 else "month"
    else:
        chosen = interval
    buckets = list(_buckets(from_date, through_date, chosen))
    if len(buckets) > MAX_SERIES_POINTS:
        raise UnprocessableError(
            "Demasiados intervalos para este rango: usa agrupación mensual o acorta el rango."
        )

    members = _filtered_members(current, "year", year_id, grade_id, course_id)
    # Solo las filas del total: cada alumno cuenta una vez por intervalo.
    total_members = select(members).where(members.c.key == TOTAL).cte("series_members")
    academic = (
        select(
            total_members.c.key,
            total_members.c.student_id,
            total_members.c.course_id,
            total_members.c.enrolled_from,
            total_members.c.enrolled_until,
        )
        .where(total_members.c.course_id.is_not(None))
        .distinct()
        .cte("series_academic_scope")
    )
    has_students = db.scalar(select(func.count()).select_from(total_members)) or 0
    points = []
    for start, end in buckets:
        totals = {TOTAL: ReportTotals(key=TOTAL, label="Total consolidado")}
        if has_students:
            school_id = current.school_id
            _activity_totals(db, total_members, school_id, start, end, totals)
            _delivery_totals(db, academic, school_id, start, end, totals)
            _attendance_totals(db, academic, school_id, start, end, totals)
        t = totals[TOTAL]
        points.append(
            SeriesPoint(
                start=start, end=end, active_seconds=t.active_seconds,
                on_time=t.on_time, late=t.late, overdue=t.overdue, pending=t.pending,
                attendance_present=t.attendance_present, attendance_absent=t.attendance_absent,
                attendance_late=t.attendance_late, attendance_justified=t.attendance_justified,
            )
        )
    return ConsolidatedSeries(interval=chosen, points=points)
