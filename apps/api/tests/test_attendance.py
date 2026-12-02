import uuid

from app.modules.attendance.models import AttendanceRecord, AttendanceSession
from tests import factories as f


def _setup(db_session, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Colegio {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    course = structure["course"]

    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"admin-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])

    teacher = f.create_user(
        db_session, display_name="Docente", cognito_sub=f"teacher-{unique_suffix}"
    )
    f.add_membership(db_session, school=school, user=teacher, role_codes=["teacher"])
    f.assign_teacher(db_session, school=school, course=course, teacher_user=teacher)

    other_teacher = f.create_user(
        db_session, display_name="Otro docente", cognito_sub=f"other-teacher-{unique_suffix}"
    )
    f.add_membership(db_session, school=school, user=other_teacher, role_codes=["teacher"])

    student_user = f.create_user(
        db_session, display_name="Ana", cognito_sub=f"ana-{unique_suffix}"
    )
    f.add_membership(db_session, school=school, user=student_user, role_codes=["student"])
    enrollment = f.enroll_student(
        db_session,
        school=school,
        structure=structure,
        student_user=student_user,
        student_number=f"ST-{unique_suffix}",
    )
    student_profile = enrollment["profile"]

    other_student_user = f.create_user(
        db_session, display_name="Bea", cognito_sub=f"bea-{unique_suffix}"
    )
    f.add_membership(db_session, school=school, user=other_student_user, role_codes=["student"])
    other_enrollment = f.enroll_student(
        db_session,
        school=school,
        structure=structure,
        student_user=other_student_user,
        student_number=f"ST2-{unique_suffix}",
    )
    other_student_profile = other_enrollment["profile"]

    guardian_user = f.create_user(
        db_session, display_name="Tutora", cognito_sub=f"guardian-{unique_suffix}"
    )
    f.add_membership(db_session, school=school, user=guardian_user, role_codes=["guardian"])
    f.link_guardian(
        db_session, school=school, guardian_user=guardian_user, student_profile=student_profile
    )

    unlinked_guardian_user = f.create_user(
        db_session, display_name="Otra tutora", cognito_sub=f"unlinked-{unique_suffix}"
    )
    f.add_membership(
        db_session, school=school, user=unlinked_guardian_user, role_codes=["guardian"]
    )

    db_session.commit()
    return {
        "school": school,
        "course": course,
        "admin": (admin, f.auth_headers(admin, school_id=school.id)),
        "teacher": (teacher, f.auth_headers(teacher, school_id=school.id)),
        "other_teacher": (other_teacher, f.auth_headers(other_teacher, school_id=school.id)),
        "student": (student_user, f.auth_headers(student_user, school_id=school.id)),
        "other_student": (
            other_student_user,
            f.auth_headers(other_student_user, school_id=school.id),
        ),
        "guardian": (guardian_user, f.auth_headers(guardian_user, school_id=school.id)),
        "unlinked_guardian": (
            unlinked_guardian_user,
            f.auth_headers(unlinked_guardian_user, school_id=school.id),
        ),
        "student_profile": student_profile,
        "other_student_profile": other_student_profile,
    }


def test_teacher_takes_attendance_for_own_course(db_session, client, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    course_id = ctx["course"].id
    _, teacher_headers = ctx["teacher"]
    student_profile = ctx["student_profile"]
    other_student_profile = ctx["other_student_profile"]

    response = client.put(
        f"/api/v1/courses/{course_id}/attendance/2026-02-10",
        headers=teacher_headers,
        json={
            "records": [
                {"student_id": str(student_profile.id), "status": "present"},
                {
                    "student_id": str(other_student_profile.id),
                    "status": "justified",
                    "justification": "Cita médica",
                },
            ]
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert len(body["records"]) == 2
    assert db_session.query(AttendanceSession).count() == 1
    assert db_session.query(AttendanceRecord).count() == 2

    roster = client.get(
        f"/api/v1/courses/{course_id}/attendance/2026-02-10", headers=teacher_headers
    )
    assert roster.status_code == 200, roster.text
    statuses = {row["student_id"]: row["status"] for row in roster.json()["students"]}
    assert statuses[str(student_profile.id)] == "present"
    assert statuses[str(other_student_profile.id)] == "justified"


def test_retaking_attendance_same_day_updates_instead_of_duplicating(
    db_session, client, unique_suffix
):
    ctx = _setup(db_session, unique_suffix)
    course_id = ctx["course"].id
    _, teacher_headers = ctx["teacher"]
    student_profile = ctx["student_profile"]
    other_student_profile = ctx["other_student_profile"]

    def take(status_for_student: str):
        return client.put(
            f"/api/v1/courses/{course_id}/attendance/2026-02-10",
            headers=teacher_headers,
            json={
                "records": [
                    {"student_id": str(student_profile.id), "status": status_for_student},
                    {"student_id": str(other_student_profile.id), "status": "absent"},
                ]
            },
        )

    first = take("present")
    assert first.status_code == 200, first.text
    second = take("late")
    assert second.status_code == 200, second.text

    assert db_session.query(AttendanceSession).count() == 1
    assert db_session.query(AttendanceRecord).count() == 2
    roster = client.get(
        f"/api/v1/courses/{course_id}/attendance/2026-02-10", headers=teacher_headers
    )
    statuses = {row["student_id"]: row["status"] for row in roster.json()["students"]}
    assert statuses[str(student_profile.id)] == "late"


def test_teacher_of_other_course_cannot_take_attendance(db_session, client, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    course_id = ctx["course"].id
    _, other_teacher_headers = ctx["other_teacher"]
    student_profile = ctx["student_profile"]

    response = client.put(
        f"/api/v1/courses/{course_id}/attendance/2026-02-10",
        headers=other_teacher_headers,
        json={"records": [{"student_id": str(student_profile.id), "status": "present"}]},
    )
    assert response.status_code == 403, response.text


def test_student_not_enrolled_in_course_is_rejected(db_session, client, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    course_id = ctx["course"].id
    _, teacher_headers = ctx["teacher"]

    response = client.put(
        f"/api/v1/courses/{course_id}/attendance/2026-02-10",
        headers=teacher_headers,
        json={"records": [{"student_id": str(uuid.uuid4()), "status": "present"}]},
    )
    assert response.status_code == 422, response.text


def test_admin_can_view_and_take_attendance_for_any_course(db_session, client, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    course_id = ctx["course"].id
    _, admin_headers = ctx["admin"]
    student_profile = ctx["student_profile"]

    response = client.put(
        f"/api/v1/courses/{course_id}/attendance/2026-02-11",
        headers=admin_headers,
        json={"records": [{"student_id": str(student_profile.id), "status": "absent"}]},
    )
    assert response.status_code == 200, response.text


def test_student_attendance_history_access_control(db_session, client, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    course_id = ctx["course"].id
    _, teacher_headers = ctx["teacher"]
    student_profile = ctx["student_profile"]

    client.put(
        f"/api/v1/courses/{course_id}/attendance/2026-02-10",
        headers=teacher_headers,
        json={"records": [{"student_id": str(student_profile.id), "status": "present"}]},
    ).raise_for_status()
    client.put(
        f"/api/v1/courses/{course_id}/attendance/2026-02-11",
        headers=teacher_headers,
        json={"records": [{"student_id": str(student_profile.id), "status": "absent"}]},
    ).raise_for_status()

    path = f"/api/v1/students/{student_profile.id}/attendance"

    admin_view = client.get(path, headers=ctx["admin"][1])
    assert admin_view.status_code == 200, admin_view.text
    assert len(admin_view.json()) == 2

    teacher_view = client.get(path, headers=teacher_headers)
    assert teacher_view.status_code == 200, teacher_view.text
    assert len(teacher_view.json()) == 2

    student_view = client.get(path, headers=ctx["student"][1])
    assert student_view.status_code == 200, student_view.text
    assert len(student_view.json()) == 2

    guardian_view = client.get(path, headers=ctx["guardian"][1])
    assert guardian_view.status_code == 200, guardian_view.text
    assert len(guardian_view.json()) == 2

    unlinked_guardian_view = client.get(path, headers=ctx["unlinked_guardian"][1])
    assert unlinked_guardian_view.status_code == 404, unlinked_guardian_view.text

    other_student_view = client.get(path, headers=ctx["other_student"][1])
    assert other_student_view.status_code == 404, other_student_view.text

    other_teacher_view = client.get(path, headers=ctx["other_teacher"][1])
    assert other_teacher_view.status_code == 404, other_teacher_view.text


def test_attendance_counts_feed_into_consolidated_report(db_session, client, unique_suffix):
    ctx = _setup(db_session, unique_suffix)
    course_id = ctx["course"].id
    _, teacher_headers = ctx["teacher"]
    student_profile = ctx["student_profile"]
    other_student_profile = ctx["other_student_profile"]

    client.put(
        f"/api/v1/courses/{course_id}/attendance/2026-02-10",
        headers=teacher_headers,
        json={
            "records": [
                {"student_id": str(student_profile.id), "status": "present"},
                {"student_id": str(other_student_profile.id), "status": "absent"},
            ]
        },
    ).raise_for_status()
    client.put(
        f"/api/v1/courses/{course_id}/attendance/2026-02-11",
        headers=teacher_headers,
        json={
            "records": [
                {"student_id": str(student_profile.id), "status": "late"},
                {
                    "student_id": str(other_student_profile.id),
                    "status": "justified",
                    "justification": "Cita médica",
                },
            ]
        },
    ).raise_for_status()

    response = client.get(
        "/api/v1/reports/consolidated",
        params={"from_date": "2026-02-01", "through_date": "2026-02-28", "group_by": "course"},
        headers=teacher_headers,
    )
    assert response.status_code == 200, response.text
    total = response.json()["total"]
    assert total["attendance_present"] == 1
    assert total["attendance_absent"] == 1
    assert total["attendance_late"] == 1
    assert total["attendance_justified"] == 1

    series = client.get(
        "/api/v1/reports/consolidated/series",
        params={"from_date": "2026-02-01", "through_date": "2026-02-28"},
        headers=teacher_headers,
    )
    assert series.status_code == 200, series.text
    body = series.json()
    assert body["interval"] == "week"
    # 1 al 28 de febrero de 2026: domingo 1 suelto + 3 semanas completas + 23-28.
    assert [p["start"] for p in body["points"]] == [
        "2026-02-01", "2026-02-02", "2026-02-09", "2026-02-16", "2026-02-23"
    ]
    week = body["points"][2]
    assert (week["attendance_present"], week["attendance_absent"]) == (1, 1)
    assert (week["attendance_late"], week["attendance_justified"]) == (1, 1)
    assert sum(p["attendance_present"] for p in body["points"]) == 1

    monthly = client.get(
        "/api/v1/reports/consolidated/series",
        params={"from_date": "2026-01-01", "through_date": "2026-11-30"},
        headers=teacher_headers,
    )
    assert monthly.json()["interval"] == "month"
    assert len(monthly.json()["points"]) == 11
    too_many = client.get(
        "/api/v1/reports/consolidated/series",
        params={"from_date": "2026-01-01", "through_date": "2026-11-30", "interval": "week"},
        headers=teacher_headers,
    )
    assert too_many.status_code == 422
