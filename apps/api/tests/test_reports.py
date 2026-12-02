from datetime import UTC, datetime
from decimal import Decimal

from app.modules.academics.models import Course, CourseEnrollment, Subject
from app.modules.billing.models import PaymentPlan, StudentInstallment, StudentPaymentPlan
from app.modules.evaluations.models import Evaluation, EvaluationGrade
from app.modules.grading.models import CriterionGrade, Rubric, RubricCriterion
from app.modules.learning.models import Assignment, Submission
from app.modules.student_activity.models import StudentActivitySlot
from tests import factories as f


def test_school_report_only_includes_published_grades_and_eligible_tasks(
    db_session, client, unique_suffix
):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Colegio {unique_suffix}")
    other_school = f.create_school(db_session, f"Otro colegio {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    course = structure["course"]
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    learner = f.create_user(db_session, display_name="Alumna", cognito_sub=f"s-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    f.add_membership(db_session, school=other_school, user=admin, role_codes=["school_admin"])
    f.add_membership(db_session, school=school, user=learner, role_codes=["student"])
    enrolled = f.enroll_student(
        db_session, school=school, structure=structure, student_user=learner, student_number="1"
    )
    profile = enrolled["profile"]

    teacher = f.create_user(db_session, display_name="Docente", cognito_sub=f"t-{unique_suffix}")
    outsider = f.create_user(db_session, display_name="Otro", cognito_sub=f"o-{unique_suffix}")
    coordinator = f.create_user(
        db_session, display_name="Coordinación", cognito_sub=f"c-{unique_suffix}"
    )
    for user in (teacher, outsider):
        f.add_membership(db_session, school=school, user=user, role_codes=["teacher"])
    f.add_membership(db_session, school=school, user=coordinator, role_codes=["coordinator"])
    f.assign_teacher(db_session, school=school, course=course, teacher_user=teacher)

    rubric = Rubric(
        school_id=school.id,
        subject_grade_level_id=structure["subject_grade_level"].id,
        grading_period_id=structure["grading_period"].id,
    )
    db_session.add(rubric)
    db_session.flush()
    criterion = RubricCriterion(
        school_id=school.id, rubric_id=rubric.id, name="Práctica", max_points=Decimal("20")
    )
    evaluation = Evaluation(
        school_id=school.id,
        course_id=course.id,
        title="Examen",
        status="published",
        created_by_user_id=admin.id,
    )
    db_session.add_all([criterion, evaluation])
    db_session.flush()
    db_session.add_all(
        [
            CriterionGrade(
                school_id=school.id,
                course_id=course.id,
                student_id=profile.id,
                rubric_criterion_id=criterion.id,
                score=Decimal("16"),
                status="published",
                recorded_by_user_id=admin.id,
            ),
            EvaluationGrade(
                school_id=school.id,
                course_id=course.id,
                student_id=profile.id,
                evaluation_id=evaluation.id,
                score=Decimal("8"),
                status="draft",
                recorded_by_user_id=admin.id,
            ),
        ]
    )
    due = datetime(2026, 2, 10, tzinfo=UTC)
    tasks = [
        Assignment(
            school_id=school.id, course_id=course.id, title=name, due_at=deadline, status=status
        )
        for name, deadline, status in [
            ("Enviada", due, "published"),
            ("Sin entregar", due, "published"),
            ("Borrador", due, "draft"),
            ("Antes de matrícula", datetime(2026, 1, 10, tzinfo=UTC), "published"),
        ]
    ]
    db_session.add_all(tasks)
    db_session.flush()
    db_session.add(
        Submission(
            school_id=school.id,
            assignment_id=tasks[0].id,
            student_id=profile.id,
            status="submitted",
            submitted_at=due,
        )
    )
    db_session.commit()

    url = f"/api/v1/reports/students/{profile.id}/academic"
    params = {"from_date": "2026-01-01", "through_date": "2026-02-28"}
    headers = f.auth_headers(admin, school_id=school.id)
    response = client.get(url, params=params, headers=headers)
    assert response.status_code == 200, response.text
    data = response.json()
    assert [(grade["item"], grade["score"], grade["max_score"]) for grade in data["grades"]] == [
        ("Práctica", "16.00", "20.00")
    ]
    assert {row["title"]: row["status"] for row in data["deliveries"]} == {
        "Enviada": "on_time",
        "Sin entregar": "overdue",
    }
    assert (
        client.get(
            url, params=params, headers=f.auth_headers(learner, school_id=school.id)
        ).status_code
        == 404
    )
    assert (
        client.get(
            url, params=params, headers=f.auth_headers(admin, school_id=other_school.id)
        ).status_code
        == 404
    )

    teacher_headers = f.auth_headers(teacher, school_id=school.id)
    assert client.get(url, params=params, headers=teacher_headers).json() == data
    activity_url = f"/api/v1/students/{profile.id}/activity"
    assert client.get(activity_url, headers=teacher_headers).status_code == 200
    for user in (outsider, learner, coordinator):
        denied_headers = f.auth_headers(user, school_id=school.id)
        assert client.get(url, params=params, headers=denied_headers).status_code == 404
        assert client.get(activity_url, headers=denied_headers).status_code == 404

    subject = Subject(school_id=school.id, code="LEN", name="Lenguaje")
    db_session.add(subject)
    db_session.flush()
    mapping = f.create_subject_grade_level(
        db_session, school=school, year=structure["year"], subject=subject, grade=structure["grade"]
    )
    second_course = Course(
        school_id=school.id,
        section_id=course.section_id,
        academic_year_id=course.academic_year_id,
        subject_grade_level_id=mapping.id,
        starts_on=course.starts_on,
        ends_on=course.ends_on,
    )
    plan = PaymentPlan(
        school_id=school.id,
        academic_year_id=course.academic_year_id,
        name="Mensualidades",
        total_amount=Decimal("100.00"),
    )
    db_session.add_all([second_course, plan])
    db_session.flush()
    student_plan = StudentPaymentPlan(
        school_id=school.id,
        academic_year_id=course.academic_year_id,
        student_id=profile.id,
        enrollment_id=enrolled["enrollment"].id,
        payment_plan_id=plan.id,
    )
    db_session.add(student_plan)
    db_session.flush()
    db_session.add_all(
        [
            StudentInstallment(
                school_id=school.id,
                student_payment_plan_id=student_plan.id,
                due_date=due.date(),
                amount=Decimal("100.00"),
            ),
            CourseEnrollment(
                school_id=school.id,
                course_id=second_course.id,
                student_id=profile.id,
                enrollment_id=enrolled["enrollment"].id,
            ),
            StudentActivitySlot(
                school_id=school.id, student_id=profile.id, started_at_epoch=int(due.timestamp())
            ),
        ]
    )
    db_session.commit()

    consolidated = "/api/v1/reports/consolidated"
    response = client.get(consolidated, params={**params, "group_by": "course"}, headers=headers)
    assert response.status_code == 200, response.text
    total = response.json()["total"]
    assert total["students"] == 1
    assert total["active_seconds"] == 15
    assert total["criterion_percent"] == "80.00"
    assert total["on_time"] == total["overdue"] == 1
    assert Decimal(total["outstanding_amount"]) == 100
    assert total["overdue_student_months"] == 1
    assert len(response.json()["groups"]) == 2

    # La tendencia reparte el mismo total del período entre sus intervalos.
    series = client.get(f"{consolidated}/series", params=params, headers=headers)
    assert series.status_code == 200, series.text
    points = series.json()["points"]
    assert points[0]["start"] == params["from_date"]
    assert points[-1]["end"] == params["through_date"]
    for field in ("active_seconds", "on_time", "late", "overdue", "pending"):
        assert sum(point[field] for point in points) == total[field], field
    teacher_series = client.get(f"{consolidated}/series", params=params, headers=teacher_headers)
    assert teacher_series.status_code == 200
    assert client.get(
        f"{consolidated}/series", params=params, headers=f.auth_headers(learner, school_id=school.id)
    ).status_code == 403

    filters = client.get(f"{consolidated}/filters", headers=headers)
    assert filters.status_code == 200, filters.text
    assert {item["id"] for item in filters.json()["courses"]} == {
        str(course.id),
        str(second_course.id),
    }
    for grouping in ("year", "grade"):
        grouped = client.get(
            consolidated,
            params={
                **params,
                "group_by": grouping,
                "year_id": str(course.academic_year_id),
                "grade_id": str(structure["grade"].id),
            },
            headers=headers,
        )
        assert grouped.status_code == 200, grouped.text
        assert grouped.json()["total"] == total
        assert len(grouped.json()["groups"]) == 1

    teacher_report = client.get(
        consolidated, params={**params, "group_by": "course"}, headers=teacher_headers
    )
    assert teacher_report.status_code == 200, teacher_report.text
    assert len(teacher_report.json()["groups"]) == 1
    denied_course = client.get(
        consolidated, params={**params, "course_id": str(second_course.id)}, headers=teacher_headers
    )
    assert denied_course.json()["total"]["students"] == 0
    assert (
        client.get(
            consolidated,
            params=params,
            headers=f.auth_headers(
                learner,
                school_id=school.id,
            ),
        ).status_code
        == 403
    )
