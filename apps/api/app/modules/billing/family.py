from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, get_current_membership
from app.core.errors import NotFoundError
from app.db.session import get_db
from app.modules.academics.models import AcademicYear
from app.modules.billing.models import (
    Payment,
    PaymentPlan,
    PaymentTransaction,
    StudentInstallment,
    StudentPaymentPlan,
)
from app.modules.billing.service import effective_status
from app.modules.identity import repository as identity_repo
from app.modules.identity.models import School, StudentProfile, User
from app.modules.identity.service import student_display_name

router = APIRouter(prefix="/family/students/{student_id}/payments", tags=["family payments"])


class FamilyStudent(BaseModel):
    id: uuid.UUID
    display_name: str | None
    student_number: str
    school_name: str


class FamilyInstallment(BaseModel):
    id: uuid.UUID
    due_date: date
    amount: Decimal
    effective_status: str
    receipt_id: uuid.UUID | None
    paid_at: date | None


class FamilyYear(BaseModel):
    year_id: uuid.UUID
    year_label: str
    year_status: str
    plan_name: str
    outstanding_amount: Decimal = Decimal("0.00")
    overdue_amount: Decimal = Decimal("0.00")
    overdue_months: int = 0
    installments: list[FamilyInstallment] = Field(default_factory=list)


class FamilyOverview(BaseModel):
    student: FamilyStudent
    years: list[FamilyYear]


class ReceiptLine(BaseModel):
    id: uuid.UUID
    due_date: date
    year_label: str
    amount: Decimal


class FamilyReceipt(BaseModel):
    id: uuid.UUID
    student: FamilyStudent
    paid_at: date
    method: str
    total: Decimal
    installments: list[ReceiptLine]


def require_family_student(
    student_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(get_current_membership),
) -> tuple[FamilyStudent, uuid.UUID, date]:
    missing = "No tienes acceso a los pagos de este alumno."
    if "guardian" not in current.role_codes:
        raise NotFoundError(missing)
    school = db.get(School, current.school_id)
    if school is None:
        raise NotFoundError(missing)
    today = datetime.now(ZoneInfo(school.timezone)).date()
    links = identity_repo.get_active_guardian_links_for_user(
        db, school.id, current.membership.user_id
    )
    if not any(
        link.school_id == school.id
        and link.student_id == student_id
        and link.valid_from <= today
        and (link.valid_to is None or today <= link.valid_to)
        for link in links
    ):
        raise NotFoundError(missing)

    profile = db.scalar(
        select(StudentProfile).where(
            StudentProfile.id == student_id,
            StudentProfile.school_id == school.id,
        )
    )
    if profile is None:
        raise NotFoundError(missing)
    user = db.get(User, profile.user_id) if profile.user_id else None
    student = FamilyStudent(
        id=profile.id,
        display_name=student_display_name(profile, user.display_name if user else None),
        student_number=profile.student_number,
        school_name=school.name,
    )
    return student, school.id, today


@router.get("", response_model=FamilyOverview)
def read_family_payments(
    response: Response,
    db: Session = Depends(get_db),
    access: tuple[FamilyStudent, uuid.UUID, date] = Depends(require_family_student),
) -> FamilyOverview:
    student, school_id, today = access
    response.headers["Cache-Control"] = "no-store"
    rows = db.execute(
        select(
            AcademicYear, PaymentPlan.name, StudentInstallment, Payment, PaymentTransaction.paid_at
        )
        .select_from(StudentPaymentPlan)
        .join(AcademicYear, AcademicYear.id == StudentPaymentPlan.academic_year_id)
        .join(PaymentPlan, PaymentPlan.id == StudentPaymentPlan.payment_plan_id)
        .outerjoin(
            StudentInstallment,
            and_(
                StudentInstallment.student_payment_plan_id == StudentPaymentPlan.id,
                StudentInstallment.school_id == school_id,
            ),
        )
        .outerjoin(
            Payment,
            and_(
                Payment.student_installment_id == StudentInstallment.id,
                Payment.school_id == school_id,
                StudentInstallment.status == "paid",
            ),
        )
        .outerjoin(
            PaymentTransaction,
            and_(
                PaymentTransaction.id == Payment.payment_transaction_id,
                PaymentTransaction.school_id == school_id,
            ),
        )
        .where(
            StudentPaymentPlan.school_id == school_id,
            StudentPaymentPlan.student_id == student.id,
            StudentPaymentPlan.status == "active",
            AcademicYear.school_id == school_id,
            PaymentPlan.school_id == school_id,
        )
        .order_by(AcademicYear.starts_on.desc(), AcademicYear.id, StudentInstallment.due_date)
    )
    years: dict[uuid.UUID, FamilyYear] = {}
    for year, plan_name, installment, payment, paid_at in rows:
        if year.id not in years:
            years[year.id] = FamilyYear(
                year_id=year.id, year_label=year.label, year_status=year.status, plan_name=plan_name
            )
        if installment is None:
            continue
        item = years[year.id]
        status = effective_status(installment, today=today)
        item.installments.append(
            FamilyInstallment(
                id=installment.id,
                due_date=installment.due_date,
                amount=installment.amount,
                effective_status=status,
                receipt_id=payment.payment_transaction_id if payment and paid_at else None,
                paid_at=paid_at,
            )
        )
        if status != "paid":
            item.outstanding_amount += installment.amount
        if status == "overdue":
            item.overdue_amount += installment.amount

    for item in years.values():
        item.overdue_months = len(
            {
                (row.due_date.year, row.due_date.month)
                for row in item.installments
                if row.effective_status == "overdue"
            }
        )
    return FamilyOverview(student=student, years=list(years.values()))


@router.get("/receipts/{receipt_id}", response_model=FamilyReceipt)
def read_family_receipt(
    receipt_id: uuid.UUID,
    response: Response,
    db: Session = Depends(get_db),
    access: tuple[FamilyStudent, uuid.UUID, date] = Depends(require_family_student),
) -> FamilyReceipt:
    student, school_id, _ = access
    rows = db.execute(
        select(PaymentTransaction, StudentInstallment, AcademicYear.label)
        .join(Payment, Payment.payment_transaction_id == PaymentTransaction.id)
        .join(StudentInstallment, StudentInstallment.id == Payment.student_installment_id)
        .join(
            StudentPaymentPlan, StudentPaymentPlan.id == StudentInstallment.student_payment_plan_id
        )
        .join(AcademicYear, AcademicYear.id == StudentPaymentPlan.academic_year_id)
        .where(
            PaymentTransaction.id == receipt_id,
            PaymentTransaction.school_id == school_id,
            Payment.school_id == school_id,
            StudentInstallment.school_id == school_id,
            StudentInstallment.status == "paid",
            StudentPaymentPlan.school_id == school_id,
            StudentPaymentPlan.student_id == student.id,
            AcademicYear.school_id == school_id,
        )
        .order_by(StudentInstallment.due_date, StudentInstallment.id)
    ).all()
    if not rows:
        raise NotFoundError("No se encontró el comprobante de pago.")
    transaction = rows[0][0]
    response.headers["Cache-Control"] = "no-store"
    return FamilyReceipt(
        id=transaction.id,
        student=student,
        paid_at=transaction.paid_at,
        method=transaction.method,
        total=sum((installment.amount for _, installment, _ in rows), Decimal("0.00")),
        installments=[
            ReceiptLine(
                id=item.id, due_date=item.due_date, year_label=year_label, amount=item.amount
            )
            for _, item, year_label in rows
        ],
    )
