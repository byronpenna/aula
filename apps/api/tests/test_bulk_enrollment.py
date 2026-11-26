from datetime import date

from sqlalchemy import select

from app.modules.academics.models import AcademicYear, Course, CourseEnrollment, Enrollment, Section
from app.modules.identity.models import StudentProfile
from tests import factories as f


def test_import_transfer_promotion_and_close_preserve_history(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Colegio {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    teacher = f.create_user(db_session, display_name="Docente", cognito_sub=f"t-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    f.add_membership(db_session, school=school, user=teacher, role_codes=["teacher"])
    f.assign_teacher(db_session, school=school, course=structure["course"], teacher_user=teacher)

    alternate = Section(
        school_id=school.id,
        academic_year_id=structure["year"].id,
        grade_level_id=structure["grade"].id,
        name="B",
    )
    next_year = AcademicYear(
        school_id=school.id,
        label="2027",
        starts_on=date(2027, 1, 1),
        ends_on=date(2027, 11, 30),
    )
    db_session.add_all([alternate, next_year])
    db_session.flush()
    new_section = Section(
        school_id=school.id,
        academic_year_id=next_year.id,
        grade_level_id=structure["grade"].id,
        name="A",
    )
    alternate_course = Course(
        school_id=school.id,
        academic_year_id=structure["year"].id,
        section_id=alternate.id,
        subject_grade_level_id=structure["subject_grade_level"].id,
        starts_on=date(2026, 1, 1),
        ends_on=date(2026, 11, 30),
    )
    db_session.add_all([new_section, alternate_course])
    db_session.flush()
    f.assign_teacher(db_session, school=school, course=alternate_course, teacher_user=teacher)
    db_session.commit()
    headers = f.auth_headers(admin, school_id=school.id)
    teacher_headers = f.auth_headers(teacher, school_id=school.id)
    url = "/api/v1/enrollments/batch"

    def reviewed(payload):
        preview = client.post(url + "/preview", json=payload, headers=headers)
        assert preview.status_code == 200, preview.text
        return preview.json()

    def apply(payload, preview):
        return client.post(
            url + "/apply",
            json={**payload, "preview_token": preview["preview_token"]},
            headers=headers,
        )

    source = str(structure["section"].id)
    batch = {
        "target_section_id": source,
        "starts_on": "2026-01-15",
        "csv_text": "\ufeffmatricula;nombres;apellidos\n001;Ana;López\n",
    }
    assert client.post(url + "/preview", json=batch, headers=teacher_headers).status_code == 403
    invalid = {**batch, "csv_text": batch["csv_text"] + "002;;\n"}
    preview = reviewed(invalid)
    assert [row["action"] for row in preview["rows"]] == ["create", "error"]
    assert apply(invalid, preview).status_code == 422
    assert (
        db_session.scalar(select(StudentProfile).where(StudentProfile.school_id == school.id))
        is None
    )

    preview = reviewed(batch)
    assert preview["course_count"] == 1
    assert apply({**batch, "starts_on": "2026-01-16"}, preview).status_code == 409
    created = apply(batch, preview)
    assert created.status_code == 200, created.text
    assert created.json()["applied"] == 1
    assert reviewed(batch)["rows"][0]["action"] == "existing"

    profile = db_session.scalar(select(StudentProfile).where(StudentProfile.school_id == school.id))
    transfer = {
        "source_section_id": source,
        "target_section_id": str(alternate.id),
        "starts_on": "2026-02-01",
    }
    preview = reviewed(transfer)
    assert preview["rows"][0]["action"] == "transfer"
    assert apply(transfer, preview).json()["applied"] == 1
    back = {
        "source_section_id": str(alternate.id),
        "target_section_id": source,
        "starts_on": "2026-03-01",
    }
    assert apply(back, reviewed(back)).json()["applied"] == 1
    links = db_session.scalars(
        select(CourseEnrollment).where(CourseEnrollment.course_id == structure["course"].id)
    ).all()
    assert sorted(link.status for link in links) == ["active", "transferred"]

    closure = f"/api/v1/academic-years/{structure['year'].id}/closure"
    assert client.get(closure, headers=headers).json()["students"] == 1
    assert client.post(closure, headers=headers).json()["status"] == "archived"
    assert client.post(url + "/preview", json=batch, headers=headers).status_code == 409
    response = client.post(
        "/api/v1/enrollments",
        headers=headers,
        json={
            "academic_year_id": str(structure["year"].id),
            "student_id": str(profile.id),
            "section_id": source,
            "starts_on": "2026-04-01",
        },
    )
    assert response.status_code == 409
    assert (
        client.post(
            f"/api/v1/courses/{structure['course'].id}/students",
            headers=teacher_headers,
            json={"student_id": str(profile.id)},
        ).status_code
        == 409
    )

    promotion = {
        "source_section_id": source,
        "target_section_id": str(new_section.id),
        "starts_on": "2027-01-01",
    }
    assert apply(promotion, reviewed(promotion)).json()["applied"] == 1
    history = db_session.scalars(
        select(Enrollment).where(Enrollment.student_id == profile.id).order_by(Enrollment.starts_on)
    ).all()
    assert [item.status for item in history] == ["transferred", "transferred", "active", "active"]
    assert history[0].ends_on == date(2026, 1, 31)
    assert history[-1].academic_year_id == next_year.id
