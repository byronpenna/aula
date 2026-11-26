from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import exists, func, select
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.permissions import BILLING_MANAGE, COURSE_READ
from app.modules.academics.models import CourseEnrollment
from app.modules.academics.service import list_visible_courses
from app.modules.billing.models import StudentInstallment, StudentPaymentPlan
from app.modules.conduct.models import ConductReport
from app.modules.evaluations.models import Evaluation, EvaluationGrade
from app.modules.grading.models import CriterionGrade
from app.modules.identity import repository as identity_repo
from app.modules.identity.models import User
from app.modules.learning.models import Assignment, Submission
from app.modules.messaging.models import CourseMessage, DirectMessage
from app.modules.messaging.router import contacts_for

FEED_LIMIT = 50
HISTORY = timedelta(days=30)
DEADLINE_WINDOW = timedelta(days=7)


class Notification(BaseModel):
    key: str
    kind: Literal["assignment", "grade", "message", "payment", "conduct"]
    title: str
    detail: str
    href: str
    occurred_at: datetime
    due_at: datetime | None = None
    read: bool = False


def _student_ids(db: Session, current: CurrentMembership) -> set[uuid.UUID]:
    user_id = current.membership.user_id
    ids = set()
    if "student" in current.role_codes:
        profile = identity_repo.get_student_profile_by_user(db, current.school_id, user_id)
        if profile is not None:
            ids.add(profile.id)
    if "guardian" in current.role_codes:
        ids.update(
            link.student_id
            for link in identity_repo.get_active_guardian_links_for_user(
                db, current.school_id, user_id
            )
        )
    return ids


def _deadlines(db, school_id, course_ids, student_ids, now):
    delivered = (
        exists()
        .where(
            Submission.school_id == school_id,
            Submission.assignment_id == Assignment.id,
            Submission.student_id == CourseEnrollment.student_id,
            Submission.submitted_at.is_not(None),
        )
        .correlate(Assignment, CourseEnrollment)
    )
    needs_delivery = exists().where(
        CourseEnrollment.school_id == school_id,
        CourseEnrollment.course_id == Assignment.course_id,
        CourseEnrollment.student_id.in_(student_ids),
        CourseEnrollment.status == "active",
        ~delivered,
    )
    assignments = db.scalars(
        select(Assignment)
        .where(
            Assignment.school_id == school_id,
            Assignment.course_id.in_(course_ids),
            Assignment.status == "published",
            Assignment.due_at > now,
            Assignment.due_at <= now + DEADLINE_WINDOW,
            needs_delivery,
        )
        .order_by(Assignment.due_at, Assignment.id)
        .limit(FEED_LIMIT)
    )
    return [
        Notification(
            key=f"assignment:{item.id}:{item.due_at.isoformat()}",
            kind="assignment",
            title="Tarea próxima a vencer",
            detail=item.title,
            href=f"/assignments/{item.id}?courseId={item.course_id}",
            occurred_at=item.due_at - DEADLINE_WINDOW,
            due_at=item.due_at,
        )
        for item in assignments
    ]


def _grades(db, school_id, courses, student_ids, since):
    published_evaluation = exists().where(
        Evaluation.id == EvaluationGrade.evaluation_id,
        Evaluation.school_id == school_id,
        Evaluation.status == "published",
    )
    events = []
    for model, tab, extra in (
        (CriterionGrade, "notas", ()),
        (EvaluationGrade, "evaluaciones", (published_evaluation,)),
    ):
        latest = func.max(model.updated_at)
        rows = db.execute(
            select(model.course_id, latest)
            .where(
                model.school_id == school_id,
                model.student_id.in_(student_ids),
                model.course_id.in_(courses),
                model.status == "published",
                model.updated_at >= since,
                *extra,
            )
            .group_by(model.course_id)
            .order_by(latest.desc(), model.course_id)
            .limit(FEED_LIMIT)
        )
        events.extend(
            Notification(
                key=f"grade:{tab}:{course_id}:{changed.isoformat()}",
                kind="grade",
                title="Notas publicadas" if tab == "notas" else "Nota de evaluación publicada",
                detail=courses[course_id],
                href=f"/courses/{course_id}?tab={tab}",
                occurred_at=changed,
            )
            for course_id, changed in rows
        )
    return events


def _direct_messages(db, current, since):
    contacts = contacts_for(current).with_only_columns(User.id, User.display_name).subquery()
    # Only the most recent incoming message in each conversation is shown.
    latest = (
        select(DirectMessage.sender_id, DirectMessage.id, DirectMessage.created_at)
        .where(
            DirectMessage.school_id == current.school_id,
            DirectMessage.recipient_id == current.membership.user_id,
            DirectMessage.created_at >= since,
        )
        .distinct(DirectMessage.sender_id)
        .order_by(DirectMessage.sender_id, DirectMessage.created_at.desc(), DirectMessage.id.desc())
        .subquery()
    )
    rows = db.execute(
        select(latest.c.sender_id, latest.c.id, latest.c.created_at, contacts.c.display_name)
        .join(contacts, contacts.c.id == latest.c.sender_id)
        .order_by(latest.c.created_at.desc(), latest.c.id.desc())
        .limit(FEED_LIMIT)
    )
    return [
        Notification(
            key=f"direct:{message_id}",
            kind="message",
            title="Mensaje privado",
            detail=name,
            href=f"/mensajes?contacto={sender_id}",
            occurred_at=created,
        )
        for sender_id, message_id, created, name in rows
    ]


def _group_messages(db, current, courses, since):
    latest = (
        select(CourseMessage.course_id, CourseMessage.id, CourseMessage.created_at)
        .where(
            CourseMessage.school_id == current.school_id,
            CourseMessage.course_id.in_(courses),
            CourseMessage.sender_id != current.membership.user_id,
            CourseMessage.created_at >= since,
        )
        .distinct(CourseMessage.course_id)
        .order_by(CourseMessage.course_id, CourseMessage.created_at.desc(), CourseMessage.id.desc())
        .subquery()
    )
    rows = db.execute(
        select(latest).order_by(latest.c.created_at.desc(), latest.c.id.desc()).limit(FEED_LIMIT)
    )
    return [
        Notification(
            key=f"group:{message_id}",
            kind="message",
            title="Mensaje del grupo",
            detail=courses[course_id],
            href=f"/courses/{course_id}?tab=mensajes",
            occurred_at=created,
        )
        for course_id, message_id, created in rows
    ]


def _payment_notices(db, school_id, today: date):
    due = StudentInstallment.due_date
    rows = db.execute(
        select(StudentPaymentPlan.academic_year_id, due, func.count())
        .join(
            StudentPaymentPlan, StudentPaymentPlan.id == StudentInstallment.student_payment_plan_id
        )
        .where(
            StudentInstallment.school_id == school_id,
            StudentPaymentPlan.school_id == school_id,
            StudentPaymentPlan.status == "active",
            StudentInstallment.status == "pending",
            due < today,
            due >= today - HISTORY,
        )
        .group_by(StudentPaymentPlan.academic_year_id, due)
        .order_by(due.desc(), StudentPaymentPlan.academic_year_id)
        .limit(FEED_LIMIT)
    )
    return [
        Notification(
            key=f"payment:{year_id}:{day.isoformat()}",
            kind="payment",
            title="Cuotas vencidas",
            detail=f"Cuotas sin pagar con ese vencimiento: {count}",
            href=f"/admin/accounting?anio={year_id}",
            occurred_at=datetime.combine(day, time.min, UTC),
        )
        for year_id, day, count in rows
    ]


def _severe_conduct(db, current, since):
    """Faltas graves de los hijos de un tutor (registradas o generadas por
    acumulación): el aviso es automático, el tutor no tiene que buscarlas."""
    student_ids = {
        link.student_id
        for link in identity_repo.get_active_guardian_links_for_user(
            db, current.school_id, current.membership.user_id
        )
    }
    if not student_ids:
        return []
    reports = db.scalars(
        select(ConductReport)
        .where(
            ConductReport.school_id == current.school_id,
            ConductReport.student_id.in_(student_ids),
            ConductReport.severity == "severe",
            ConductReport.status != "voided",
            ConductReport.created_at >= since,
        )
        .order_by(ConductReport.created_at.desc(), ConductReport.id)
        .limit(FEED_LIMIT)
    )
    return [
        Notification(
            key=f"conduct:{report.id}",
            kind="conduct",
            title="Falta grave registrada",
            detail=report.code_label,
            href=f"/students/{report.student_id}?tab=conducta",
            occurred_at=report.created_at,
        )
        for report in reports
    ]


def build_feed(db: Session, current: CurrentMembership) -> list[Notification]:
    now = datetime.now(UTC)
    since = now - HISTORY
    events = []
    if COURSE_READ in current.permission_codes:
        courses = {
            course.id: course.name or "Curso sin nombre asignado"
            for course in list_visible_courses(db, current, current.membership.user_id)
            if course.status == "active"
        }
        if courses:
            student_ids = _student_ids(db, current)
            if student_ids:
                events.extend(_deadlines(db, current.school_id, courses, student_ids, now))
                events.extend(_grades(db, current.school_id, courses, student_ids, since))
            events.extend(_group_messages(db, current, courses, since))
    if "student" in current.role_codes:
        events.extend(_direct_messages(db, current, since))
    if "guardian" in current.role_codes:
        events.extend(_severe_conduct(db, current, since))
    if BILLING_MANAGE in current.permission_codes:
        events.extend(_payment_notices(db, current.school_id, date.today()))
    return sorted(events, key=lambda event: (event.occurred_at, event.key), reverse=True)[
        :FEED_LIMIT
    ]
