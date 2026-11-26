from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from app.modules.billing.models import PaymentPlan, StudentInstallment, StudentPaymentPlan
from app.modules.grading.models import CriterionGrade, Rubric, RubricCriterion
from app.modules.learning.models import Assignment, Submission
from app.modules.messaging.models import CourseMessage, DirectMessage
from tests import factories as f


def test_notification_feed_permissions_and_read_state(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Colegio {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    course_id = structure["course"].id
    accounts = {}
    for name, role in [
        ("Ana", "student"),
        ("Bea", "student"),
        ("Celia", "student"),
        ("Admin", "school_admin"),
    ]:
        user = f.create_user(db_session, display_name=name, cognito_sub=f"{name}-{unique_suffix}")
        f.add_membership(db_session, school=school, user=user, role_codes=[role])
        accounts[name] = user, f.auth_headers(user, school_id=school.id)
    enrollment = f.enroll_student(
        db_session,
        school=school,
        structure=structure,
        student_user=accounts["Ana"][0],
        student_number="01",
    )
    f.enroll_student(
        db_session,
        school=school,
        structure=structure,
        student_user=accounts["Bea"][0],
        student_number="02",
    )
    profile = enrollment["profile"]
    admin = accounts["Admin"][0]
    now = datetime.now(UTC)
    rubric = Rubric(
        school_id=school.id,
        subject_grade_level_id=structure["subject_grade_level"].id,
        grading_period_id=structure["grading_period"].id,
    )
    plan = PaymentPlan(
        school_id=school.id,
        academic_year_id=structure["year"].id,
        name="Plan",
        total_amount=Decimal("100"),
    )
    assignment = Assignment(
        school_id=school.id,
        course_id=course_id,
        title="Trabajo",
        status="published",
        due_at=now + timedelta(days=2),
    )
    db_session.add_all([rubric, plan, assignment])
    db_session.flush()
    criterion = RubricCriterion(
        school_id=school.id,
        rubric_id=rubric.id,
        name="Criterio",
        max_points=Decimal("10"),
    )
    assigned_plan = StudentPaymentPlan(
        school_id=school.id,
        student_id=profile.id,
        academic_year_id=structure["year"].id,
        enrollment_id=enrollment["enrollment"].id,
        payment_plan_id=plan.id,
    )
    db_session.add_all([criterion, assigned_plan])
    db_session.flush()
    db_session.add_all(
        [
            CriterionGrade(
                school_id=school.id,
                student_id=profile.id,
                course_id=course_id,
                rubric_criterion_id=criterion.id,
                score=Decimal("9"),
                status="published",
                recorded_by_user_id=admin.id,
            ),
            StudentInstallment(
                school_id=school.id,
                student_payment_plan_id=assigned_plan.id,
                due_date=date.today() - timedelta(days=1),
                amount=Decimal("100"),
            ),
            DirectMessage(
                school_id=school.id,
                sender_id=accounts["Bea"][0].id,
                recipient_id=accounts["Ana"][0].id,
                body="Privado",
                created_at=now,
            ),
            CourseMessage(
                school_id=school.id,
                course_id=course_id,
                sender_id=admin.id,
                body="Grupo",
                created_at=now,
            ),
        ]
    )
    db_session.commit()
    url = "/api/v1/notifications"
    ana = client.get(url, headers=accounts["Ana"][1])
    assert ana.status_code == 200, ana.text
    assert ana.json()["unread"] == 4
    assert {item["kind"] for item in ana.json()["items"]} == {"assignment", "grade", "message"}
    private = next(item for item in ana.json()["items"] if item["key"].startswith("direct:"))
    assert private["href"] == f"/mensajes?contacto={accounts['Bea'][0].id}"
    assert all(item["detail"] != "Privado" for item in ana.json()["items"])
    assert client.get(url, headers=accounts["Celia"][1]).json()["items"] == []
    bea = client.get(url, headers=accounts["Bea"][1]).json()
    assert {item["kind"] for item in bea["items"]} == {"assignment", "message"}
    assert all(item["key"] != private["key"] for item in bea["items"])
    assert {
        item["kind"] for item in client.get(url, headers=accounts["Admin"][1]).json()["items"]
    } == {
        "payment",
    }

    keys = [item["key"] for item in ana.json()["items"]]
    for _ in range(2):
        marked = client.post(url + "/read", headers=accounts["Ana"][1], json={"keys": keys})
        assert marked.status_code == 204, marked.text
    assert client.get(url, headers=accounts["Ana"][1]).json()["unread"] == 0
    assert client.get(url, headers=accounts["Bea"][1]).json()["unread"] == 2

    db_session.add(
        Submission(
            school_id=school.id,
            student_id=profile.id,
            assignment_id=assignment.id,
            status="submitted",
            submitted_at=now,
        )
    )
    db_session.commit()
    assert all(
        item["kind"] != "assignment"
        for item in client.get(url, headers=accounts["Ana"][1]).json()["items"]
    )
