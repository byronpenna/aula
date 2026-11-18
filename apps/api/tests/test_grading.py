"""Rúbricas de evaluación por materia-grado y período, y notas de alumnos por
criterio (sección nueva, "manejar notas"): dos cursos de la misma materia-grado
—distintas secciones, distintos docentes— comparten automáticamente la misma
rúbrica; grabar notas es acción de quien administra el curso puntual, igual
criterio que ver su alumnado; publicarlas es una acción aparte (`grade:publish`)
que las hace visibles a alumno/tutor."""

from __future__ import annotations

from app.modules.academics.models import Course, Section
from tests import factories as f


def _admin_headers(db_session, school, unique_suffix):
    admin = f.create_user(db_session, display_name="Admin", cognito_sub=f"a-{unique_suffix}")
    f.add_membership(db_session, school=school, user=admin, role_codes=["school_admin"])
    db_session.commit()
    return admin, f.auth_headers(admin, school_id=school.id)


def test_two_courses_same_subject_grade_level_share_rubric(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    admin, admin_headers = _admin_headers(db_session, school, unique_suffix)

    # Segunda sección/curso de la MISMA materia-grado (ej. "Matemática" de
    # "Primero", dos paralelos con dos docentes distintos).
    second_section = Section(
        school_id=school.id,
        academic_year_id=structure["year"].id,
        grade_level_id=structure["grade"].id,
        name="B",
    )
    db_session.add(second_section)
    db_session.flush()
    second_course = Course(
        school_id=school.id,
        section_id=second_section.id,
        subject_grade_level_id=structure["subject_grade_level"].id,
        academic_year_id=structure["year"].id,
        starts_on=structure["year"].starts_on,
        ends_on=structure["year"].ends_on,
    )
    db_session.add(second_course)
    db_session.commit()

    rubric_resp = client.post(
        "/api/v1/rubrics",
        headers=admin_headers,
        json={
            "subject_grade_level_id": str(structure["subject_grade_level"].id),
            "grading_period_id": str(structure["grading_period"].id),
        },
    )
    assert rubric_resp.status_code == 200, rubric_resp.text
    rubric_id = rubric_resp.json()["id"]

    criterion_resp = client.post(
        f"/api/v1/rubrics/{rubric_id}/criteria",
        headers=admin_headers,
        json={"name": "Tareas", "max_points": "6", "sort_order": 0},
    )
    assert criterion_resp.status_code == 200, criterion_resp.text

    for course_id in (str(structure["course"].id), str(second_course.id)):
        resolved = client.get(
            f"/api/v1/courses/{course_id}/grading-periods/{structure['grading_period'].id}/rubric",
            headers=admin_headers,
        )
        assert resolved.status_code == 200
        assert resolved.json()["id"] == rubric_id


def test_rubric_rejects_duplicate_and_mismatched_period_year(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    _, admin_headers = _admin_headers(db_session, school, unique_suffix)

    payload = {
        "subject_grade_level_id": str(structure["subject_grade_level"].id),
        "grading_period_id": str(structure["grading_period"].id),
    }
    first = client.post("/api/v1/rubrics", headers=admin_headers, json=payload)
    assert first.status_code == 200

    dup = client.post("/api/v1/rubrics", headers=admin_headers, json=payload)
    assert dup.status_code == 409

    from app.modules.academics.models import AcademicYear, GradingPeriod

    other_year = AcademicYear(
        school_id=school.id, label=f"OtroY{unique_suffix}",
        starts_on=structure["year"].starts_on, ends_on=structure["year"].ends_on,
    )
    db_session.add(other_year)
    db_session.flush()
    other_period = GradingPeriod(
        school_id=school.id, academic_year_id=other_year.id, name="Otro período",
        starts_on=structure["year"].starts_on, ends_on=structure["year"].ends_on,
    )
    db_session.add(other_period)
    db_session.commit()

    mismatched = client.post(
        "/api/v1/rubrics",
        headers=admin_headers,
        json={
            "subject_grade_level_id": str(structure["subject_grade_level"].id),
            "grading_period_id": str(other_period.id),
        },
    )
    assert mismatched.status_code == 422


def _setup_rubric(db_session, school, structure):
    return f.create_rubric_with_criteria(
        db_session,
        school=school,
        subject_grade_level=structure["subject_grade_level"],
        grading_period=structure["grading_period"],
        criteria=[("Tareas", "6"), ("Examen", "4")],
    )


def test_teacher_records_and_publishes_grade_then_student_sees_it(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    rubric_data = _setup_rubric(db_session, school, structure)
    criterion = rubric_data["criteria"][0]

    teacher = f.create_user(db_session, display_name="Docente", cognito_sub=f"t-{unique_suffix}")
    f.add_membership(db_session, school=school, user=teacher, role_codes=["teacher"])
    f.assign_teacher(db_session, school=school, course=structure["course"], teacher_user=teacher)

    student_user = f.create_user(db_session, display_name="Alumno", cognito_sub=f"s-{unique_suffix}")
    f.add_membership(db_session, school=school, user=student_user, role_codes=["student"])
    enrolled = f.enroll_student(
        db_session, school=school, structure=structure, student_user=student_user,
        student_number=f"N-{unique_suffix}",
    )
    db_session.commit()

    teacher_headers = f.auth_headers(teacher, school_id=school.id)
    student_headers = f.auth_headers(student_user, school_id=school.id)

    record_resp = client.put(
        f"/api/v1/courses/{structure['course'].id}/students/{enrolled['profile'].id}"
        f"/criterion-grades/{criterion.id}",
        headers=teacher_headers,
        json={"score": "5.5"},
    )
    assert record_resp.status_code == 200, record_resp.text
    assert record_resp.json()["status"] == "draft"

    # Fuera de rango (max_points=6): rechazado.
    bad_resp = client.put(
        f"/api/v1/courses/{structure['course'].id}/students/{enrolled['profile'].id}"
        f"/criterion-grades/{criterion.id}",
        headers=teacher_headers,
        json={"score": "99"},
    )
    assert bad_resp.status_code == 422

    period_id = structure["grading_period"].id
    grades_url = f"/api/v1/courses/{structure['course'].id}/grading-periods/{period_id}/grades"

    # Borrador: visible para el docente, no para el alumno.
    teacher_view = client.get(grades_url, headers=teacher_headers)
    assert teacher_view.status_code == 200
    assert len(teacher_view.json()) == 1
    assert teacher_view.json()[0]["status"] == "draft"

    student_view_before = client.get(grades_url, headers=student_headers)
    assert student_view_before.status_code == 200
    assert student_view_before.json() == []

    publish_resp = client.post(
        f"/api/v1/courses/{structure['course'].id}/grading-periods/{period_id}/publish",
        headers=teacher_headers,
    )
    assert publish_resp.status_code == 200, publish_resp.text
    assert publish_resp.json()[0]["status"] == "published"

    student_view_after = client.get(grades_url, headers=student_headers)
    assert student_view_after.status_code == 200
    assert len(student_view_after.json()) == 1
    assert student_view_after.json()[0]["score"] == "5.50"


def test_other_teacher_cannot_record_grade_for_course_not_assigned(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    rubric_data = _setup_rubric(db_session, school, structure)
    criterion = rubric_data["criteria"][0]

    other_teacher = f.create_user(db_session, display_name="Otro docente", cognito_sub=f"ot-{unique_suffix}")
    f.add_membership(db_session, school=school, user=other_teacher, role_codes=["teacher"])
    db_session.commit()

    headers = f.auth_headers(other_teacher, school_id=school.id)
    resp = client.put(
        f"/api/v1/courses/{structure['course'].id}/students/{structure['course'].id}"
        f"/criterion-grades/{criterion.id}",
        headers=headers,
        json={"score": "5"},
    )
    assert resp.status_code in (403, 404)


def test_criterion_from_other_subject_grade_level_rejected(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)

    from app.modules.academics.models import Subject

    other_subject = Subject(school_id=school.id, code=f"OTR{unique_suffix}", name="Otra materia")
    db_session.add(other_subject)
    db_session.flush()
    other_sgl = f.create_subject_grade_level(
        db_session, school=school, year=structure["year"], subject=other_subject, grade=structure["grade"]
    )
    other_rubric_data = f.create_rubric_with_criteria(
        db_session, school=school, subject_grade_level=other_sgl, grading_period=structure["grading_period"],
        criteria=[("Otro criterio", "10")],
    )
    other_criterion = other_rubric_data["criteria"][0]

    teacher = f.create_user(db_session, display_name="Docente", cognito_sub=f"t2-{unique_suffix}")
    f.add_membership(db_session, school=school, user=teacher, role_codes=["teacher"])
    f.assign_teacher(db_session, school=school, course=structure["course"], teacher_user=teacher)
    student_user = f.create_user(db_session, display_name="Alumno", cognito_sub=f"s2-{unique_suffix}")
    f.add_membership(db_session, school=school, user=student_user, role_codes=["student"])
    enrolled = f.enroll_student(
        db_session, school=school, structure=structure, student_user=student_user,
        student_number=f"N2-{unique_suffix}",
    )
    db_session.commit()

    headers = f.auth_headers(teacher, school_id=school.id)
    resp = client.put(
        f"/api/v1/courses/{structure['course'].id}/students/{enrolled['profile'].id}"
        f"/criterion-grades/{other_criterion.id}",
        headers=headers,
        json={"score": "5"},
    )
    assert resp.status_code == 422


def test_rubric_criteria_total_capped_at_100(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    admin, admin_headers = _admin_headers(db_session, school, unique_suffix)

    rubric_resp = client.post(
        "/api/v1/rubrics",
        headers=admin_headers,
        json={
            "subject_grade_level_id": str(structure["subject_grade_level"].id),
            "grading_period_id": str(structure["grading_period"].id),
        },
    )
    rubric_id = rubric_resp.json()["id"]

    first = client.post(
        f"/api/v1/rubrics/{rubric_id}/criteria",
        headers=admin_headers,
        json={"name": "Tareas", "max_points": "60", "sort_order": 0},
    )
    assert first.status_code == 200, first.text

    # 60 + 50 = 110 > 100: rechazado.
    over_limit = client.post(
        f"/api/v1/rubrics/{rubric_id}/criteria",
        headers=admin_headers,
        json={"name": "Examen", "max_points": "50", "sort_order": 1},
    )
    assert over_limit.status_code == 422

    # 60 + 40 = 100: exacto en el límite, permitido.
    at_limit = client.post(
        f"/api/v1/rubrics/{rubric_id}/criteria",
        headers=admin_headers,
        json={"name": "Examen", "max_points": "40", "sort_order": 1},
    )
    assert at_limit.status_code == 200, at_limit.text
    second_criterion_id = at_limit.json()["id"]

    # Subir el segundo criterio de 40 a 41 también se pasaría de 100.
    bump = client.patch(
        f"/api/v1/rubrics/criteria/{second_criterion_id}",
        headers=admin_headers,
        json={"max_points": "41"},
    )
    assert bump.status_code == 422

    # Archivar el segundo y crear uno nuevo de 40 sí debe caber (60 archivado no cuenta).
    archive_first = client.post(
        f"/api/v1/rubrics/criteria/{first.json()['id']}/archive", headers=admin_headers
    )
    assert archive_first.status_code == 200

    third = client.post(
        f"/api/v1/rubrics/{rubric_id}/criteria",
        headers=admin_headers,
        json={"name": "Participación", "max_points": "60", "sort_order": 2},
    )
    assert third.status_code == 200, third.text

    # Reactivar el primer criterio (60 pts) ahora sí excede 40 + 60 + 60.
    reactivate = client.post(
        f"/api/v1/rubrics/criteria/{first.json()['id']}/activate", headers=admin_headers
    )
    assert reactivate.status_code == 422


def test_delete_rubric_allowed_before_grades_blocked_after(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    _, admin_headers = _admin_headers(db_session, school, unique_suffix)

    empty_rubric = client.post(
        "/api/v1/rubrics",
        headers=admin_headers,
        json={
            "subject_grade_level_id": str(structure["subject_grade_level"].id),
            "grading_period_id": str(structure["grading_period"].id),
        },
    )
    rubric_id = empty_rubric.json()["id"]
    delete_resp = client.delete(f"/api/v1/rubrics/{rubric_id}", headers=admin_headers)
    assert delete_resp.status_code == 204

    # Ya borrada: no puede volver a crearse con el mismo choque de unicidad, prueba
    # de que la fila realmente desapareció (si solo se hubiera archivado, el POST
    # de abajo chocaría con 409).
    recreate = client.post(
        "/api/v1/rubrics",
        headers=admin_headers,
        json={
            "subject_grade_level_id": str(structure["subject_grade_level"].id),
            "grading_period_id": str(structure["grading_period"].id),
        },
    )
    assert recreate.status_code == 200, recreate.text
    # Libera de nuevo el cupo (materia-grado, período) para que _setup_rubric
    # pueda crear la rúbrica que sí va a terminar con una nota encima.
    client.delete(f"/api/v1/rubrics/{recreate.json()['id']}", headers=admin_headers)

    rubric_data = _setup_rubric(db_session, school, structure)
    criterion = rubric_data["criteria"][0]
    teacher = f.create_user(db_session, display_name="Docente", cognito_sub=f"td-{unique_suffix}")
    f.add_membership(db_session, school=school, user=teacher, role_codes=["teacher"])
    f.assign_teacher(db_session, school=school, course=structure["course"], teacher_user=teacher)
    student_user = f.create_user(db_session, display_name="Alumno", cognito_sub=f"sd-{unique_suffix}")
    f.add_membership(db_session, school=school, user=student_user, role_codes=["student"])
    enrolled = f.enroll_student(
        db_session, school=school, structure=structure, student_user=student_user,
        student_number=f"ND-{unique_suffix}",
    )
    db_session.commit()

    teacher_headers = f.auth_headers(teacher, school_id=school.id)
    record_resp = client.put(
        f"/api/v1/courses/{structure['course'].id}/students/{enrolled['profile'].id}"
        f"/criterion-grades/{criterion.id}",
        headers=teacher_headers,
        json={"score": "5"},
    )
    assert record_resp.status_code == 200, record_resp.text

    blocked_delete = client.delete(
        f"/api/v1/rubrics/{rubric_data['rubric'].id}", headers=admin_headers
    )
    assert blocked_delete.status_code == 422

    archive_instead = client.post(
        f"/api/v1/rubrics/{rubric_data['rubric'].id}/archive", headers=admin_headers
    )
    assert archive_instead.status_code == 200
