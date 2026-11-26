"""Estado de pagos de un alumno en su ficha (/students/:id, sección nueva):
docente que comparte un curso con él, o admin/coordinación — nunca el propio
alumno ni su tutor (academics_service.require_student_billing_access, más
angosto que require_student_access). "paid"/"pending"/"overdue" se calcula al
leer contra la fecha de hoy; registrar un pago sigue siendo billing:manage (solo
admin/finance) — la ficha del alumno es de solo lectura, nunca un docente puede
marcar nada como pagado (ver test_billing_payments.py para el módulo de pagos)."""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select

from app.modules.identity.models import GuardianStudentLink, StudentProfile
from tests import factories as f


def _setup_student_with_plan(db_session, client, unique_suffix, *, due_dates):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    teacher = f.create_user(db_session, display_name="Docente", cognito_sub=f"t-{unique_suffix}")
    f.add_membership(db_session, school=school, user=teacher, role_codes=["teacher"])
    f.assign_teacher(db_session, school=school, course=structure["course"], teacher_user=teacher)
    other_teacher = f.create_user(
        db_session, display_name="Otro Docente", cognito_sub=f"ot-{unique_suffix}"
    )
    f.add_membership(db_session, school=school, user=other_teacher, role_codes=["teacher"])
    student_user = f.create_user(
        db_session, display_name="Alumno", cognito_sub=f"s-{unique_suffix}"
    )
    f.add_membership(db_session, school=school, user=student_user, role_codes=["student"])
    enrolled = f.enroll_student(
        db_session,
        school=school,
        structure=structure,
        student_user=student_user,
        student_number=f"N-{unique_suffix}",
    )
    guardian = f.create_user(db_session, display_name="Tutor", cognito_sub=f"g-{unique_suffix}")
    f.add_membership(db_session, school=school, user=guardian, role_codes=["guardian"])
    f.link_guardian(
        db_session, school=school, guardian_user=guardian, student_profile=enrolled["profile"]
    )
    db_session.commit()

    admin_headers = f.auth_headers(admin, school_id=school.id)
    year_id = structure["year"].id
    student_id = enrolled["profile"].id

    plan_id = client.post(
        f"/api/v1/academic-years/{year_id}/payment-plans",
        headers=admin_headers,
        json={"name": "Plan", "total_amount": str(Decimal("100.00") * len(due_dates))},
    ).json()["id"]
    client.post(
        f"/api/v1/payment-plans/{plan_id}/installments",
        headers=admin_headers,
        json={"due_dates": due_dates},
    )
    client.post(
        f"/api/v1/academic-years/{year_id}/students/{student_id}/payment-plan",
        headers=admin_headers,
        json={"payment_plan_id": plan_id},
    )

    return {
        "admin_headers": admin_headers,
        "teacher_headers": f.auth_headers(teacher, school_id=school.id),
        "other_teacher_headers": f.auth_headers(other_teacher, school_id=school.id),
        "student_headers": f.auth_headers(student_user, school_id=school.id),
        "guardian_headers": f.auth_headers(guardian, school_id=school.id),
        "student_id": student_id,
    }


def test_sharing_teacher_and_admin_see_status_with_overdue_computed(
    db_session, client, unique_suffix
):
    ctx = _setup_student_with_plan(
        db_session, client, unique_suffix, due_dates=["2026-01-05", "2026-12-05"]
    )

    for headers in (ctx["admin_headers"], ctx["teacher_headers"]):
        resp = client.get(f"/api/v1/students/{ctx['student_id']}/payment-status", headers=headers)
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body is not None
        assert Decimal(body["outstanding_amount"]) == 200
        assert Decimal(body["overdue_amount"]) == 100
        assert body["overdue_months"] == 1
        statuses = {i["due_date"]: i["effective_status"] for i in body["installments"]}
        assert statuses["2026-01-05"] == "overdue"
        assert statuses["2026-12-05"] == "pending"


def test_unrelated_teacher_guardian_and_student_cannot_view_status(
    db_session, client, unique_suffix
):
    ctx = _setup_student_with_plan(db_session, client, unique_suffix, due_dates=["2026-12-05"])

    for headers in (ctx["other_teacher_headers"], ctx["guardian_headers"], ctx["student_headers"]):
        resp = client.get(f"/api/v1/students/{ctx['student_id']}/payment-status", headers=headers)
        assert resp.status_code == 404


def test_admin_records_payment_but_teacher_cannot(db_session, client, unique_suffix):
    ctx = _setup_student_with_plan(db_session, client, unique_suffix, due_dates=["2026-01-05"])

    status_resp = client.get(
        f"/api/v1/students/{ctx['student_id']}/payment-status", headers=ctx["admin_headers"]
    )
    installment_id = status_resp.json()["installments"][0]["id"]
    assert status_resp.json()["installments"][0]["effective_status"] == "overdue"

    forbidden = client.post(
        "/api/v1/payment-transactions",
        headers=ctx["teacher_headers"],
        json={
            "student_installment_ids": [installment_id],
            "method": "cash",
            "amount_tendered": "100.00",
        },
    )
    assert forbidden.status_code == 403

    pay_resp = client.post(
        "/api/v1/payment-transactions",
        headers=ctx["admin_headers"],
        json={
            "student_installment_ids": [installment_id],
            "method": "cash",
            "amount_tendered": "100.00",
        },
    )
    assert pay_resp.status_code == 200, pay_resp.text
    assert pay_resp.json()["method"] == "cash"

    status_after_pay = client.get(
        f"/api/v1/students/{ctx['student_id']}/payment-status", headers=ctx["admin_headers"]
    )
    assert Decimal(status_after_pay.json()["outstanding_amount"]) == 0
    assert Decimal(status_after_pay.json()["overdue_amount"]) == 0
    assert status_after_pay.json()["overdue_months"] == 0
    assert status_after_pay.json()["installments"][0]["status"] == "paid"
    assert status_after_pay.json()["installments"][0]["effective_status"] == "paid"
    assert status_after_pay.json()["installments"][0]["payment"]["method"] == "cash"

    refreshed = client.get(
        f"/api/v1/students/{ctx['student_id']}/payment-status", headers=ctx["teacher_headers"]
    )
    assert refreshed.json()["installments"][0]["effective_status"] == "paid"
    # El docente ve el pago pero no puede anularlo.
    assert (
        client.delete(
            f"/api/v1/student-installments/{installment_id}/payments",
            headers=ctx["teacher_headers"],
        ).status_code
        == 403
    )

    void_resp = client.delete(
        f"/api/v1/student-installments/{installment_id}/payments", headers=ctx["admin_headers"]
    )
    assert void_resp.status_code == 200
    assert void_resp.json()["effective_status"] == "overdue"
    assert void_resp.json()["payment"] is None


def test_no_active_year_or_no_plan_returns_null_not_error(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    teacher = f.create_user(db_session, display_name="Docente", cognito_sub=f"t-{unique_suffix}")
    f.add_membership(db_session, school=school, user=teacher, role_codes=["teacher"])
    f.assign_teacher(db_session, school=school, course=structure["course"], teacher_user=teacher)
    student_user = f.create_user(
        db_session, display_name="Alumno", cognito_sub=f"s-{unique_suffix}"
    )
    f.add_membership(db_session, school=school, user=student_user, role_codes=["student"])
    enrolled = f.enroll_student(
        db_session,
        school=school,
        structure=structure,
        student_user=student_user,
        student_number=f"N-{unique_suffix}",
    )
    db_session.commit()

    resp = client.get(
        f"/api/v1/students/{enrolled['profile'].id}/payment-status",
        headers=f.auth_headers(teacher, school_id=school.id),
    )
    assert resp.status_code == 200
    assert resp.json() is None


def test_family_payment_overview_and_receipts_require_a_current_link(
    db_session, client, unique_suffix
):
    today = date.today()
    dates = [today - timedelta(days=80), today - timedelta(days=40), today + timedelta(days=10)]
    ctx = _setup_student_with_plan(
        db_session, client, unique_suffix, due_dates=[day.isoformat() for day in dates]
    )
    staff = ctx["admin_headers"]
    guardian = ctx["guardian_headers"]
    student_id = ctx["student_id"]
    url = f"/api/v1/family/students/{student_id}/payments"

    initial = client.get(url, headers=guardian)
    assert initial.status_code == 200, initial.text
    assert initial.headers["cache-control"] == "no-store"
    year = initial.json()["years"][0]
    assert Decimal(year["outstanding_amount"]) == 300
    assert Decimal(year["overdue_amount"]) == 200
    assert year["overdue_months"] == 2
    assert all(row["receipt_id"] is None for row in year["installments"])
    assert client.get(url, headers=ctx["student_headers"]).status_code == 404
    assert client.get(url, headers=ctx["teacher_headers"]).status_code == 404

    paid = client.post(
        "/api/v1/payment-transactions",
        headers=staff,
        json={
            "student_installment_ids": [row["id"] for row in year["installments"][:2]],
            "method": "cash",
            "amount_tendered": "200.00",
        },
    )
    assert paid.status_code == 200, paid.text
    receipt_id = paid.json()["id"]
    receipt_url = f"{url}/receipts/{receipt_id}"
    result = client.get(receipt_url, headers=guardian)
    assert result.status_code == 200, result.text
    receipt = result.json()
    assert Decimal(receipt["total"]) == 200
    assert len(receipt["installments"]) == 2
    assert "recorded_by_user_id" not in receipt
    assert "amount_tendered" not in receipt

    link = db_session.scalar(
        select(GuardianStudentLink)
        .join(StudentProfile, StudentProfile.id == GuardianStudentLink.student_id)
        .where(StudentProfile.student_number == f"N-{unique_suffix}")
    )
    other_child = StudentProfile(school_id=link.school_id, student_number=f"O-{unique_suffix}")
    db_session.add(other_child)
    db_session.flush()
    db_session.add(
        GuardianStudentLink(
            school_id=link.school_id,
            guardian_id=link.guardian_id,
            student_id=other_child.id,
            valid_from=today - timedelta(days=1),
            status="active",
        )
    )
    db_session.commit()
    other_url = f"/api/v1/family/students/{other_child.id}/payments"
    assert client.get(other_url, headers=guardian).json()["years"] == []
    assert client.get(f"{other_url}/receipts/{receipt_id}", headers=guardian).status_code == 404

    archive = client.post(f"/api/v1/academic-years/{year['year_id']}/archive", headers=staff)
    assert archive.status_code == 200, archive.text
    updated = client.get(url, headers=guardian).json()["years"][0]
    assert updated["year_status"] == "archived"
    assert Decimal(updated["outstanding_amount"]) == 100
    assert updated["overdue_months"] == 0
    assert updated["installments"][0]["receipt_id"] == receipt_id

    voided = client.delete(
        f"/api/v1/student-installments/{year['installments'][0]['id']}/payments",
        headers=staff,
    )
    assert voided.status_code == 200, voided.text
    corrected = client.get(receipt_url, headers=guardian).json()
    assert Decimal(corrected["total"]) == 100
    assert len(corrected["installments"]) == 1

    link.valid_to = today - timedelta(days=2)
    db_session.commit()
    assert client.get(url, headers=guardian).status_code == 404
    assert client.get(receipt_url, headers=guardian).status_code == 404
