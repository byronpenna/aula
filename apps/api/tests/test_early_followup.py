from datetime import UTC, datetime, timedelta
from decimal import Decimal

from app.modules.grading.models import CriterionGrade, Rubric, RubricCriterion
from app.modules.learning.models import Assignment, Submission
from app.modules.student_activity.models import StudentActivitySlot
from tests import factories as f


def test_early_followup_uses_course_scope_and_only_academic_signals(
    db_session, client, unique_suffix
):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Colegio {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    course = structure["course"]
    accounts = {}
    for name, role in [
        ("Docente", "teacher"),
        ("Otro", "teacher"),
        ("Admin", "school_admin"),
        ("Ana", "student"),
        ("Bea", "student"),
    ]:
        user = f.create_user(db_session, display_name=name, cognito_sub=f"{name}-{unique_suffix}")
        f.add_membership(db_session, school=school, user=user, role_codes=[role])
        accounts[name] = user, f.auth_headers(user, school_id=school.id)
    teacher, teacher_headers = accounts["Docente"]
    f.assign_teacher(db_session, school=school, course=course, teacher_user=teacher)
    profiles = {
        name: f.enroll_student(
            db_session,
            school=school,
            structure=structure,
            student_user=accounts[name][0],
            student_number=name,
        )["profile"]
        for name in ("Ana", "Bea")
    }

    due = datetime(2026, 2, 10, tzinfo=UTC)
    assignments = [
        Assignment(
            school_id=school.id,
            course_id=course.id,
            title=f"Tarea {i}",
            due_at=due,
            status="published" if i < 4 else "draft",
        )
        for i in range(5)
    ]
    rubric = Rubric(
        school_id=school.id,
        subject_grade_level_id=structure["subject_grade_level"].id,
        grading_period_id=structure["grading_period"].id,
    )
    db_session.add_all([*assignments, rubric])
    db_session.flush()
    criterion = RubricCriterion(
        school_id=school.id,
        rubric_id=rubric.id,
        name="Práctica",
        max_points=Decimal("20"),
    )
    db_session.add(criterion)
    db_session.flush()
    for name, profile in profiles.items():
        db_session.add(
            CriterionGrade(
                school_id=school.id,
                course_id=course.id,
                student_id=profile.id,
                rubric_criterion_id=criterion.id,
                score=Decimal("10"),
                recorded_by_user_id=teacher.id,
                updated_at=due,
                status="published" if name == "Ana" else "draft",
            )
        )
        for item in assignments[:2] if name == "Ana" else assignments[:4]:
            db_session.add(
                Submission(
                    school_id=school.id,
                    assignment_id=item.id,
                    student_id=profile.id,
                    status="submitted",
                    submitted_at=due + timedelta(days=1) if name == "Ana" else due,
                )
            )
    db_session.add(
        StudentActivitySlot(
            school_id=school.id,
            student_id=profiles["Ana"].id,
            started_at_epoch=int(due.timestamp()),
        )
    )
    db_session.commit()

    path = "/api/v1/reports/early-followup"
    filters = {"from_date": "2026-02-01", "through_date": "2026-02-28"}
    response = client.get(path, headers=teacher_headers, params=filters)
    assert response.status_code == 200, response.text
    report = response.json()
    assert report["students"] == report["total_cases"] == 1
    item = report["cases"][0]
    assert item["student_name"] == "Ana"
    assert item["signals"] == ["overdue", "late", "low_grade"]
    assert item["overdue"] == item["late"] == 2
    assert Decimal(item["criterion_percent"]) == 50
    assert item["active_seconds"] == 15
    assert response.headers["cache-control"] == "no-store"

    no_alerts = client.get(
        path,
        headers=teacher_headers,
        params={
            **filters,
            "overdue_min": 3,
            "late_min": 3,
            "grade_min_count": 2,
        },
    )
    assert no_alerts.json()["total_cases"] == 0
    only_grades = client.get(
        path,
        headers=accounts["Admin"][1],
        params={
            **filters,
            "signal": "low_grade",
            "course_id": str(course.id),
            "grade_id": str(structure["grade"].id),
            "year_id": str(structure["year"].id),
        },
    )
    assert only_grades.json()["total_cases"] == 1
    assert client.get(path, headers=accounts["Otro"][1], params=filters).json()["total_cases"] == 0
    assert client.get(path, headers=accounts["Bea"][1], params=filters).status_code == 403
    assert (
        client.get(path, headers=teacher_headers, params={**filters, "overdue_min": 0}).status_code
        == 422
    )
