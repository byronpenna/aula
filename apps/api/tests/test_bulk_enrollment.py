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


def test_import_extra_data_guardians_and_overwrite_choices(db_session, client, unique_suffix):
    from app.modules.identity.models import GuardianProfile, GuardianStudentLink

    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Colegio {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    existing = StudentProfile(
        school_id=school.id, student_number="900", first_name="Luis", last_name="Pérez"
    )
    other = StudentProfile(
        school_id=school.id,
        student_number="901",
        first_name="Eva",
        last_name="Ruiz",
        birth_date=date(2015, 1, 1),
    )
    known_guardian = GuardianProfile(
        school_id=school.id, full_name="Rosa Ruiz", phone="7000-0000", national_id="11111111-1"
    )
    db_session.add_all([existing, other, known_guardian])
    db_session.commit()
    headers = f.auth_headers(admin, school_id=school.id)
    url = "/api/v1/enrollments/batch"
    header = (
        "matricula,nombres,apellidos,fecha_nacimiento,tutor_nombre,tutor_parentesco,"
        "tutor_telefono,tutor_correo,tutor_dui\n"
    )
    batch = {
        "target_section_id": str(structure["section"].id),
        "starts_on": "2026-01-15",
        "include_courses": False,
        "csv_text": header
        + "100,Ana,López,14/03/2015,María López,madre,7012-3456,maria@example.com,\n"
        + "101,José,López,2017-09-02,María López,madre,7012-3456,maria@example.com,\n"
        + "900,Luis,Pérez,10/10/2014,,,,,\n"
        + "901,Eva,Ruiz,02/02/2016,Rosa Ruiz,madre,7999-9999,,11111111-1\n",
    }

    bad = {**batch, "csv_text": header + "102,Leo,Gil,31/02/2015,,,,,\n103,Mia,Paz,,,madre,,,\n"}
    rows = client.post(url + "/preview", json=bad, headers=headers).json()["rows"]
    assert [row["action"] for row in rows] == ["error", "error"]
    assert "fecha de nacimiento" in rows[0]["message"]
    assert "tutor_nombre" in rows[1]["message"]

    preview = client.post(url + "/preview", json=batch, headers=headers)
    assert preview.status_code == 200, preview.text
    rows = {row["student_number"]: row for row in preview.json()["rows"]}
    assert rows["100"]["action"] == "create"
    assert [c["field"] for c in rows["900"]["updates"]] == ["fecha_nacimiento"]
    assert rows["900"]["conflicts"] == []
    assert {c["field"] for c in rows["901"]["conflicts"]} == {"fecha_nacimiento", "tutor_telefono"}
    assert [c["field"] for c in rows["901"]["updates"]] == ["tutor_vinculo"]

    # Elegir sobrescribir no cambia el preview_token: es una decisión, no parte del plan.
    applied = client.post(
        url + "/apply",
        json={
            **batch,
            "overwrite_student_numbers": ["901"],
            "preview_token": preview.json()["preview_token"],
        },
        headers=headers,
    )
    assert applied.status_code == 200, applied.text
    assert applied.json()["applied"] == 4
    assert applied.json()["updated"] == 2

    db_session.expire_all()
    siblings = db_session.scalars(
        select(StudentProfile).where(StudentProfile.student_number.in_(["100", "101"]))
    ).all()
    assert {s.birth_date for s in siblings} == {date(2015, 3, 14), date(2017, 9, 2)}
    created = db_session.scalars(
        select(GuardianProfile).where(
            GuardianProfile.school_id == school.id, GuardianProfile.full_name == "María López"
        )
    ).all()
    assert len(created) == 1
    links = db_session.scalars(
        select(GuardianStudentLink).where(GuardianStudentLink.guardian_id == created[0].id)
    ).all()
    assert len(links) == 2
    db_session.refresh(existing)
    db_session.refresh(other)
    db_session.refresh(known_guardian)
    assert existing.birth_date == date(2014, 10, 10)
    assert other.birth_date == date(2016, 2, 2)
    assert known_guardian.phone == "7999-9999"

    # Sin sobrescribir, los datos distintos se conservan.
    again = {
        **batch,
        "csv_text": header + "901,Eva,Ruiz,03/03/2016,Rosa Ruiz,abuela,7111-1111,,11111111-1\n",
    }
    preview = client.post(url + "/preview", json=again, headers=headers).json()
    assert preview["rows"][0]["action"] == "existing"
    assert {c["field"] for c in preview["rows"][0]["conflicts"]} == {
        "fecha_nacimiento",
        "tutor_telefono",
        "tutor_parentesco",
    }
    result = client.post(
        url + "/apply", json={**again, "preview_token": preview["preview_token"]}, headers=headers
    ).json()
    assert result["applied"] == 0 and result["updated"] == 0
    db_session.refresh(other)
    assert other.birth_date == date(2016, 2, 2)
