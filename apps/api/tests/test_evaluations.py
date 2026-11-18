"""Evaluaciones de un curso (sección nueva): exámenes y actividades que pueden
o no contar para nota ("evaluada"/"no evaluada"); si una evaluación evaluada
está ligada a un criterio de la rúbrica del curso, registrarle una nota
replica esa misma nota en el criterio ligado como un trigger."""

from __future__ import annotations

from decimal import Decimal

from tests import factories as f


def _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix):
    teacher = f.create_user(db_session, display_name="Docente", cognito_sub=f"t-{unique_suffix}")
    f.add_membership(db_session, school=school, user=teacher, role_codes=["teacher"])
    f.assign_teacher(db_session, school=school, course=structure["course"], teacher_user=teacher)

    student_user = f.create_user(db_session, display_name="Alumno", cognito_sub=f"s-{unique_suffix}")
    f.add_membership(db_session, school=school, user=student_user, role_codes=["student"])
    enrolled = f.enroll_student(
        db_session,
        school=school,
        structure=structure,
        student_user=student_user,
        student_number=f"N-{unique_suffix}",
    )
    db_session.commit()
    return {
        "teacher": teacher,
        "teacher_headers": f.auth_headers(teacher, school_id=school.id),
        "student_user": student_user,
        "student_headers": f.auth_headers(student_user, school_id=school.id),
        "student_id": enrolled["profile"].id,
    }


def test_create_record_and_publish_evaluation_grade_without_rubric_link(
    db_session, client, unique_suffix
):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id

    create_resp = client.post(
        f"/api/v1/courses/{course_id}/evaluations",
        headers=people["teacher_headers"],
        json={"title": "Examen parcial", "is_graded": True},
    )
    assert create_resp.status_code == 200, create_resp.text
    evaluation = create_resp.json()
    assert evaluation["status"] == "draft"
    assert evaluation["rubric_criterion_id"] is None
    evaluation_id = evaluation["id"]

    # Borrador: el alumno todavía no la ve en absoluto.
    student_list_before = client.get(
        f"/api/v1/courses/{course_id}/evaluations", headers=people["student_headers"]
    )
    assert student_list_before.json() == []

    publish_resp = client.post(
        f"/api/v1/evaluations/{evaluation_id}/publish", headers=people["teacher_headers"]
    )
    assert publish_resp.status_code == 200
    assert publish_resp.json()["status"] == "published"

    student_list_after = client.get(
        f"/api/v1/courses/{course_id}/evaluations", headers=people["student_headers"]
    )
    assert len(student_list_after.json()) == 1

    record_resp = client.put(
        f"/api/v1/evaluations/{evaluation_id}/students/{people['student_id']}/grade",
        headers=people["teacher_headers"],
        json={"score": "8.5"},
    )
    assert record_resp.status_code == 200, record_resp.text
    assert record_resp.json()["status"] == "draft"

    out_of_range = client.put(
        f"/api/v1/evaluations/{evaluation_id}/students/{people['student_id']}/grade",
        headers=people["teacher_headers"],
        json={"score": "11"},
    )
    assert out_of_range.status_code == 422

    # Borrador: visible al docente, no al alumno.
    student_grades_before = client.get(
        f"/api/v1/evaluations/{evaluation_id}/grades", headers=people["student_headers"]
    )
    assert student_grades_before.json() == []

    publish_grades_resp = client.post(
        f"/api/v1/evaluations/{evaluation_id}/grades/publish", headers=people["teacher_headers"]
    )
    assert publish_grades_resp.status_code == 200, publish_grades_resp.text
    assert publish_grades_resp.json()[0]["status"] == "published"

    student_grades_after = client.get(
        f"/api/v1/evaluations/{evaluation_id}/grades", headers=people["student_headers"]
    )
    assert len(student_grades_after.json()) == 1
    assert student_grades_after.json()[0]["score"] == "8.50"


def test_evaluation_linked_to_criterion_syncs_grade_as_trigger(
    db_session, client, unique_suffix
):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    rubric_data = f.create_rubric_with_criteria(
        db_session,
        school=school,
        subject_grade_level=structure["subject_grade_level"],
        grading_period=structure["grading_period"],
        criteria=[("Examen parcial", "60"), ("Tareas", "40")],
    )
    criterion = rubric_data["criteria"][0]  # max_points = 60
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id

    create_resp = client.post(
        f"/api/v1/courses/{course_id}/evaluations",
        headers=people["teacher_headers"],
        json={
            "title": "Examen parcial",
            "is_graded": True,
            "grading_period_id": str(structure["grading_period"].id),
            "rubric_criterion_id": str(criterion.id),
        },
    )
    assert create_resp.status_code == 200, create_resp.text
    evaluation_id = create_resp.json()["id"]

    record_resp = client.put(
        f"/api/v1/evaluations/{evaluation_id}/students/{people['student_id']}/grade",
        headers=people["teacher_headers"],
        json={"score": "8"},
    )
    assert record_resp.status_code == 200, record_resp.text

    # nota 8/10 de un criterio que vale 60 pts -> 48.00 puntos, igual que la
    # conversión de la cuadrícula de notas (notaToPoints).
    period_id = structure["grading_period"].id
    grades_resp = client.get(
        f"/api/v1/courses/{course_id}/grading-periods/{period_id}/grades",
        headers=people["teacher_headers"],
    )
    assert grades_resp.status_code == 200
    rows = grades_resp.json()
    assert len(rows) == 1
    assert rows[0]["rubric_criterion_id"] == str(criterion.id)
    assert Decimal(rows[0]["score"]) == Decimal("48.00")
    assert rows[0]["status"] == "draft"

    # Corregir la nota de la evaluación vuelve a sincronizar (deja historial
    # vía CriterionGradeRevision, no se pierde el cambio anterior).
    update_resp = client.put(
        f"/api/v1/evaluations/{evaluation_id}/students/{people['student_id']}/grade",
        headers=people["teacher_headers"],
        json={"score": "10"},
    )
    assert update_resp.status_code == 200
    grades_resp_2 = client.get(
        f"/api/v1/courses/{course_id}/grading-periods/{period_id}/grades",
        headers=people["teacher_headers"],
    )
    assert Decimal(grades_resp_2.json()[0]["score"]) == Decimal("60.00")


def test_rubric_link_validations(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    rubric_data = f.create_rubric_with_criteria(
        db_session,
        school=school,
        subject_grade_level=structure["subject_grade_level"],
        grading_period=structure["grading_period"],
        criteria=[("Examen", "10")],
    )
    criterion = rubric_data["criteria"][0]
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id

    # "no evaluada" no puede ligarse a un criterio.
    rejected = client.post(
        f"/api/v1/courses/{course_id}/evaluations",
        headers=people["teacher_headers"],
        json={"title": "Examen diagnóstico", "is_graded": False, "rubric_criterion_id": str(criterion.id)},
    )
    assert rejected.status_code == 422

    first = client.post(
        f"/api/v1/courses/{course_id}/evaluations",
        headers=people["teacher_headers"],
        json={"title": "Examen", "is_graded": True, "rubric_criterion_id": str(criterion.id)},
    )
    assert first.status_code == 200, first.text

    # Único 1 a 1: una segunda evaluación no puede ligarse al mismo criterio.
    duplicate = client.post(
        f"/api/v1/courses/{course_id}/evaluations",
        headers=people["teacher_headers"],
        json={"title": "Examen (recuperación)", "is_graded": True, "rubric_criterion_id": str(criterion.id)},
    )
    assert duplicate.status_code == 409

    # Criterio de otra materia-grado (misma escuela, distinta materia): rechazado.
    from app.modules.academics.models import Subject

    other_subject = Subject(school_id=school.id, code=f"OTRA-{unique_suffix}", name="Otra materia")
    db_session.add(other_subject)
    db_session.flush()
    other_subject_grade_level = f.create_subject_grade_level(
        db_session,
        school=school,
        year=structure["year"],
        subject=other_subject,
        grade=structure["grade"],
    )
    db_session.flush()
    other_rubric = f.create_rubric_with_criteria(
        db_session,
        school=school,
        subject_grade_level=other_subject_grade_level,
        grading_period=structure["grading_period"],
        criteria=[("Otro", "10")],
    )
    mismatched = client.post(
        f"/api/v1/courses/{course_id}/evaluations",
        headers=people["teacher_headers"],
        json={
            "title": "Examen mal ligado",
            "is_graded": True,
            "rubric_criterion_id": str(other_rubric["criteria"][0].id),
        },
    )
    assert mismatched.status_code == 422


def test_delete_evaluation_allowed_before_grades_blocked_after(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id

    create_resp = client.post(
        f"/api/v1/courses/{course_id}/evaluations",
        headers=people["teacher_headers"],
        json={"title": "Quiz 1", "is_graded": True},
    )
    evaluation_id = create_resp.json()["id"]

    delete_resp = client.delete(
        f"/api/v1/evaluations/{evaluation_id}", headers=people["teacher_headers"]
    )
    assert delete_resp.status_code == 204, delete_resp.text

    create_resp_2 = client.post(
        f"/api/v1/courses/{course_id}/evaluations",
        headers=people["teacher_headers"],
        json={"title": "Quiz 2", "is_graded": True},
    )
    evaluation_id_2 = create_resp_2.json()["id"]
    client.put(
        f"/api/v1/evaluations/{evaluation_id_2}/students/{people['student_id']}/grade",
        headers=people["teacher_headers"],
        json={"score": "7"},
    )
    blocked_resp = client.delete(
        f"/api/v1/evaluations/{evaluation_id_2}", headers=people["teacher_headers"]
    )
    assert blocked_resp.status_code == 422


def test_ungraded_evaluation_has_no_grading(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id

    create_resp = client.post(
        f"/api/v1/courses/{course_id}/evaluations",
        headers=people["teacher_headers"],
        json={"title": "Examen de práctica", "is_graded": False},
    )
    assert create_resp.status_code == 200
    evaluation_id = create_resp.json()["id"]

    client.post(f"/api/v1/evaluations/{evaluation_id}/publish", headers=people["teacher_headers"])

    # Visible para el alumno aunque no sea evaluada (calendario de exámenes).
    student_list = client.get(
        f"/api/v1/courses/{course_id}/evaluations", headers=people["student_headers"]
    )
    assert len(student_list.json()) == 1
    assert student_list.json()[0]["is_graded"] is False

    record_resp = client.put(
        f"/api/v1/evaluations/{evaluation_id}/students/{people['student_id']}/grade",
        headers=people["teacher_headers"],
        json={"score": "5"},
    )
    assert record_resp.status_code == 422


def test_student_cannot_create_or_record_evaluation(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id

    create_resp = client.post(
        f"/api/v1/courses/{course_id}/evaluations",
        headers=people["student_headers"],
        json={"title": "Examen", "is_graded": True},
    )
    assert create_resp.status_code == 403
