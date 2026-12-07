"""Matrícula → inscripción en la sección del año, plan de pagos y cobro de la
cuota de matrícula.

Aprobar una ficha (interna o de las familias) exige elegir la sección del año
lectivo, el plan de pagos y registrar el pago de la matrícula, que es la PRIMERA
cuota del plan (p. ej. $65 el 5 de enero en "Matrícula y mensualidades 2027").
Así la matrícula queda en Contabilidad como cualquier otro cobro, con su vuelto o
su número de autorización.

Todo se valida en `plan_enrollment` ANTES de tocar nada (igual que
`_match_student`), para que un error no deje una aprobación a medias; después
`apply_enrollment` crea la inscripción, asigna el plan y registra el cobro en la
misma transacción que el alumno y su tutor.
"""

from __future__ import annotations

import unicodedata
import uuid
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.errors import ConflictError, UnprocessableError
from app.modules.academics import repository as academics_repo
from app.modules.academics.models import AcademicYear, Enrollment, GradeLevel, Section
from app.modules.admissions.models import AdmissionApplication, AdmissionLink
from app.modules.admissions.schemas import AdmissionEnrollment
from app.modules.billing import repository as billing_repo
from app.modules.billing import service as billing_service
from app.modules.billing.models import (
    PaymentPlan,
    PaymentPlanInstallment,
    PaymentTransaction,
    StudentInstallment,
    StudentPaymentPlan,
)
from app.modules.identity.models import StudentProfile
from app.modules.identity.service import record_audit_event


def find_academic_year(db: Session, school_id: uuid.UUID, school_year: int) -> AcademicYear | None:
    """El año académico del año lectivo de la ficha: por su nombre ("2027") o,
    si se nombró distinto, por el año en que empieza."""
    years = academics_repo.list_academic_years(db, school_id)
    by_label = [y for y in years if y.label.strip() == str(school_year)]
    by_start = [y for y in years if y.starts_on.year == school_year]
    candidates = by_label or by_start
    if not candidates:
        return None
    # Si hay más de uno, el abierto.
    return next((y for y in candidates if y.status == "active"), candidates[0])


def _plans_with_fee(
    db: Session, school_id: uuid.UUID, year_id: uuid.UUID
) -> list[tuple[PaymentPlan, list[PaymentPlanInstallment]]]:
    result = []
    for plan in billing_repo.list_payment_plans(db, school_id, year_id):
        if plan.status != "active":
            continue
        installments = billing_repo.list_plan_installments(db, plan.id)
        if installments:
            result.append((plan, installments))
    return result


def _plain(text: str) -> str:
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()


def default_plan(
    plans: list[tuple[PaymentPlan, list[PaymentPlanInstallment]]],
) -> PaymentPlan | None:
    """El plan que trae la matrícula ("Matrícula y mensualidades 2027"); si
    ninguno la nombra, el primero creado."""
    named = next((p for p, _ in plans if "matricula" in _plain(p.name)), None)
    return named or (plans[0][0] if plans else None)


def section_label(db: Session, section: Section | None) -> tuple[str | None, str | None]:
    if section is None:
        return None, None
    grade = db.get(GradeLevel, section.grade_level_id)
    return section.name, grade.name if grade else None


def _full_section_name(db: Session, section: Section) -> str:
    name, grade = section_label(db, section)
    return f"{grade} {name}".strip() if grade else name or ""


def options(db: Session, school_id: uuid.UUID, school_year: int) -> dict:
    year = find_academic_year(db, school_id, school_year)
    if year is None:
        return {
            "school_year": school_year,
            "academic_year_id": None,
            "academic_year_label": None,
            "year_open": False,
            "sections": [],
            "plans": [],
            "default_plan_id": None,
        }
    grades = {g.id: g for g in academics_repo.list_grade_levels(db, school_id)}
    sections = sorted(
        (
            s for s in academics_repo.list_sections(db, school_id)
            if s.academic_year_id == year.id and s.status == "active"
        ),
        key=lambda s: (
            grades[s.grade_level_id].sort_order if s.grade_level_id in grades else 0,
            s.name,
        ),
    )
    plans = _plans_with_fee(db, school_id, year.id)
    default = default_plan(plans)
    return {
        "school_year": school_year,
        "academic_year_id": year.id,
        "academic_year_label": year.label,
        "year_open": year.status == "active",
        "sections": [
            {
                "id": s.id,
                "name": s.name,
                "grade_level_name": grades[s.grade_level_id].name
                if s.grade_level_id in grades
                else None,
            }
            for s in sections
        ],
        "plans": [
            {
                "id": plan.id,
                "name": plan.name,
                "total_amount": plan.total_amount,
                "installments": len(installments),
                "enrollment_fee": installments[0].amount,
                "enrollment_due_date": installments[0].due_date,
            }
            for plan, installments in plans
        ],
        "default_plan_id": default.id if default else None,
    }


def link_plan(db: Session, link: AdmissionLink) -> tuple[PaymentPlan | None, Decimal | None]:
    """Plan y cuota de matrícula que se le anuncian a la familia en el enlace."""
    if link.payment_plan_id is not None:
        plan = db.get(PaymentPlan, link.payment_plan_id)
        installments = billing_repo.list_plan_installments(db, plan.id) if plan else []
        if plan is not None and installments:
            return plan, installments[0].amount
    year = find_academic_year(db, link.school_id, link.school_year)
    if year is None:
        return None, None
    plans = _plans_with_fee(db, link.school_id, year.id)
    plan = default_plan(plans)
    if plan is None:
        return None, None
    fee = next(installments[0].amount for p, installments in plans if p.id == plan.id)
    return plan, fee


def validate_link_plan(
    db: Session, school_id: uuid.UUID, school_year: int, plan_id: uuid.UUID
) -> None:
    plan = billing_repo.get_payment_plan(db, school_id, plan_id)
    year = find_academic_year(db, school_id, school_year)
    if plan is None or year is None or plan.academic_year_id != year.id:
        raise UnprocessableError(f"El plan de pagos indicado no es del año {school_year}.")
    if plan.status != "active":
        raise UnprocessableError("Ese plan de pagos está archivado.")
    if not billing_repo.list_plan_installments(db, plan.id):
        raise UnprocessableError("Ese plan de pagos no tiene cuotas configuradas.")


def current_enrollment(
    db: Session, school_id: uuid.UUID, student: StudentProfile | None, school_year: int
) -> Enrollment | None:
    if student is None:
        return None
    year = find_academic_year(db, school_id, school_year)
    if year is None:
        return None
    return academics_repo.get_enrollment_for_student_year(db, school_id, student.id, year.id)


def current_section(
    db: Session, school_id: uuid.UUID, student: StudentProfile | None, school_year: int
) -> tuple[uuid.UUID | None, str | None]:
    enrollment = current_enrollment(db, school_id, student, school_year)
    if enrollment is None:
        return None, None
    section = db.get(Section, enrollment.section_id)
    return (section.id, _full_section_name(db, section)) if section else (None, None)


@dataclass
class EnrollmentPlan:
    year: AcademicYear
    section: Section
    plan: PaymentPlan
    fee: Decimal
    payload: AdmissionEnrollment
    existing_enrollment: Enrollment | None
    # Plan activo del alumno en el año que se reutiliza (el mismo plan elegido).
    existing_assignment: StudentPaymentPlan | None
    # Cuota de matrícula ya pagada en ese plan: no se cobra dos veces.
    paid_installment: StudentInstallment | None


def plan_enrollment(
    db: Session,
    school_id: uuid.UUID,
    school_year: int,
    student: StudentProfile | None,
    payload: AdmissionEnrollment,
) -> EnrollmentPlan:
    """Valida sección, plan y pago. Solo lee."""
    year = find_academic_year(db, school_id, school_year)
    if year is None:
        raise UnprocessableError(
            f"No existe el año académico {school_year}. Créelo en Académico, con sus "
            "secciones y su plan de pagos, antes de aprobar matrículas."
        )
    if year.status != "active":
        raise ConflictError(f"El año académico {year.label} está cerrado; no admite matrículas.")

    section = academics_repo.get_section(db, school_id, payload.section_id)
    if section is None or section.academic_year_id != year.id:
        raise UnprocessableError(f"La sección elegida no pertenece al año {year.label}.")
    if section.status != "active":
        raise UnprocessableError("La sección elegida está archivada.")

    plan = billing_repo.get_payment_plan(db, school_id, payload.payment_plan_id)
    if plan is None or plan.academic_year_id != year.id:
        raise UnprocessableError(f"El plan de pagos elegido no es del año {year.label}.")
    if plan.status != "active":
        raise UnprocessableError("El plan de pagos elegido está archivado.")
    installments = billing_repo.list_plan_installments(db, plan.id)
    if not installments:
        raise UnprocessableError(
            "El plan de pagos elegido no tiene cuotas; configúrelas en Contabilidad."
        )
    fee = installments[0].amount

    existing_enrollment = existing_assignment = paid_installment = None
    if student is not None:
        existing_enrollment = academics_repo.get_enrollment_for_student_year(
            db, school_id, student.id, year.id
        )
        if existing_enrollment is not None and existing_enrollment.section_id != section.id:
            enrolled_in = db.get(Section, existing_enrollment.section_id)
            raise ConflictError(
                f"El alumno ya está inscrito en {_full_section_name(db, enrolled_in)} en "
                f"{year.label}. Elija esa sección o cambie su inscripción en Académico."
            )
        active = billing_repo.get_active_student_payment_plan(db, school_id, student.id, year.id)
        if active is not None and active.payment_plan_id == plan.id:
            existing_assignment = active
            first = billing_repo.list_student_installments(db, active.id)[0]
            if first.status == "paid":
                paid_installment = first
        elif active is not None and billing_repo.has_any_payment_for_assignment(
            db, school_id, active.id
        ):
            current_plan = db.get(PaymentPlan, active.payment_plan_id)
            raise ConflictError(
                f"El alumno ya tiene el plan “{current_plan.name}” con pagos registrados en "
                f"{year.label}. Elija ese plan o ajústelo en Contabilidad."
            )

    if paid_installment is None:
        payment = payload.payment
        if payment.method == "card" and not payment.authorization_number:
            raise UnprocessableError("El pago con tarjeta requiere el número de autorización.")
        if payment.method == "cash":
            if payment.amount_tendered is None:
                raise UnprocessableError("Indique con cuánto pagó para calcular el vuelto.")
            if payment.amount_tendered < fee:
                raise UnprocessableError(
                    f"El monto entregado (${payment.amount_tendered:.2f}) es menor que la "
                    f"matrícula (${fee:.2f})."
                )

    return EnrollmentPlan(
        year=year,
        section=section,
        plan=plan,
        fee=fee,
        payload=payload,
        existing_enrollment=existing_enrollment,
        existing_assignment=existing_assignment,
        paid_installment=paid_installment,
    )


def apply_enrollment(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    application: AdmissionApplication,
    student: StudentProfile,
    plan: EnrollmentPlan,
    request_id: str | None,
) -> None:
    """Inscribe, asigna el plan y cobra la matrícula. Sin commit: lo hace quien
    aprueba, junto con el alumno y su tutor."""
    enrollment = plan.existing_enrollment
    if enrollment is None:
        enrollment = Enrollment(
            school_id=current.school_id,
            academic_year_id=plan.year.id,
            student_id=student.id,
            section_id=plan.section.id,
            starts_on=max(plan.year.starts_on, date.today()),
        )
        db.add(enrollment)
        db.flush()
        record_audit_event(
            db,
            school_id=current.school_id,
            actor_id=user_id,
            action="enrollment.create",
            target_type="enrollment",
            target_id=str(enrollment.id),
            changes={"source": "admission", "admission_id": str(application.id)},
            request_id=request_id,
        )

    assignment = plan.existing_assignment
    if assignment is None:
        assignment, _, _ = billing_service.assign_plan_to_student(
            db, current, plan.year.id, student.id, plan.plan.id, request_id, commit=False
        )

    if plan.paid_installment is not None:
        payment = billing_repo.get_payment_for_installment(
            db, current.school_id, plan.paid_installment.id
        )
        transaction_id = payment.payment_transaction_id if payment else None
    else:
        first = billing_repo.list_student_installments(db, assignment.id)[0]
        payment = plan.payload.payment
        transaction, _ = billing_service.record_payment_transaction(
            db,
            current,
            user_id,
            [first.id],
            payment.method,
            payment.authorization_number,
            payment.amount_tendered,
            payment.paid_at,
            request_id,
            commit=False,
        )
        transaction_id = transaction.id

    application.enrollment_id = enrollment.id
    application.student_payment_plan_id = assignment.id
    application.payment_transaction_id = transaction_id
    # La sección 09 muestra la sección real asignada (antes era texto libre).
    application.school_use = {
        **(application.school_use or {}),
        "assigned_section": _full_section_name(db, plan.section),
    }


def record(db: Session, application: AdmissionApplication) -> dict | None:
    """Inscripción, plan y pago de la matrícula que dejó la aprobación."""
    if application.enrollment_id is None and application.student_payment_plan_id is None:
        return None
    enrollment = (
        db.get(Enrollment, application.enrollment_id) if application.enrollment_id else None
    )
    year = db.get(AcademicYear, enrollment.academic_year_id) if enrollment else None
    section = db.get(Section, enrollment.section_id) if enrollment else None
    section_name, grade_name = section_label(db, section)
    assignment = (
        db.get(StudentPaymentPlan, application.student_payment_plan_id)
        if application.student_payment_plan_id
        else None
    )
    plan = db.get(PaymentPlan, assignment.payment_plan_id) if assignment else None
    first = billing_repo.list_student_installments(db, assignment.id)[0] if assignment else None
    transaction = (
        db.get(PaymentTransaction, application.payment_transaction_id)
        if application.payment_transaction_id
        else None
    )
    # Un pago anulado después en Contabilidad deja la matrícula sin pagar.
    still_paid = first is not None and first.status == "paid"
    return {
        "academic_year_label": year.label if year else None,
        "section_name": section_name,
        "grade_level_name": grade_name,
        "plan_name": plan.name if plan else None,
        "enrollment_fee": first.amount if first else None,
        "enrollment_due_date": first.due_date if first else None,
        "payment": {
            "method": transaction.method,
            "amount_total": transaction.amount_total,
            "amount_tendered": transaction.amount_tendered,
            "change_given": transaction.change_given,
            "authorization_number": transaction.authorization_number,
            "paid_at": transaction.paid_at,
        }
        if transaction is not None and still_paid
        else None,
    }
