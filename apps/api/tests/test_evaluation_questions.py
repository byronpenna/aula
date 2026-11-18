"""Evaluaciones estilo examen (sección nueva): banco de preguntas, intento del
alumno y calificación automática/manual (ver app/modules/evaluations/service.py)."""

from __future__ import annotations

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
        "teacher_headers": f.auth_headers(teacher, school_id=school.id),
        "student_headers": f.auth_headers(student_user, school_id=school.id),
        "student_id": enrolled["profile"].id,
    }


def _create_exam_evaluation(client, teacher_headers, course_id, title="Examen"):
    resp = client.post(
        f"/api/v1/courses/{course_id}/evaluations",
        headers=teacher_headers,
        json={"title": title, "is_graded": True},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()["id"]


def test_build_single_choice_question_rejects_invalid_configurations(
    db_session, client, unique_suffix
):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id
    evaluation_id = _create_exam_evaluation(client, people["teacher_headers"], course_id)

    too_few_options = client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={"kind": "single_choice", "prompt": "¿2+2?", "points": "2", "options": [
            {"label": "4", "is_correct": True},
        ]},
    )
    assert too_few_options.status_code == 422

    no_correct = client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={"kind": "single_choice", "prompt": "¿2+2?", "points": "2", "options": [
            {"label": "4", "is_correct": False},
            {"label": "5", "is_correct": False},
        ]},
    )
    assert no_correct.status_code == 422

    two_correct = client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={"kind": "single_choice", "prompt": "¿2+2?", "points": "2", "options": [
            {"label": "4", "is_correct": True},
            {"label": "5", "is_correct": True},
        ]},
    )
    assert two_correct.status_code == 422

    ok = client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={"kind": "single_choice", "prompt": "¿2+2?", "points": "2", "options": [
            {"label": "4", "is_correct": True},
            {"label": "5", "is_correct": False},
        ]},
    )
    assert ok.status_code == 200, ok.text
    assert len(ok.json()["options"]) == 2

    # El alumno nunca ve cuál opción es la correcta.
    student_list = client.get(
        f"/api/v1/evaluations/{evaluation_id}/questions", headers=people["student_headers"]
    )
    assert student_list.status_code == 200
    assert all(not o["is_correct"] for q in student_list.json() for o in q["options"])

    # El docente sí.
    teacher_list = client.get(
        f"/api/v1/evaluations/{evaluation_id}/questions", headers=people["teacher_headers"]
    )
    assert any(o["is_correct"] for q in teacher_list.json() for o in q["options"])


def test_questions_locked_once_evaluation_published(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id
    evaluation_id = _create_exam_evaluation(client, people["teacher_headers"], course_id)

    client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={
            "kind": "true_false", "prompt": "El sol es una estrella.", "points": "100",
            "correct_boolean": True,
        },
    )
    client.post(f"/api/v1/evaluations/{evaluation_id}/publish", headers=people["teacher_headers"])

    blocked = client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={"kind": "short_answer", "prompt": "Explica.", "points": "1"},
    )
    assert blocked.status_code == 422


def test_publish_requires_points_to_sum_100(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id
    evaluation_id = _create_exam_evaluation(client, people["teacher_headers"], course_id)

    client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={"kind": "short_answer", "prompt": "Explica.", "points": "40"},
    )
    too_low = client.post(
        f"/api/v1/evaluations/{evaluation_id}/publish", headers=people["teacher_headers"]
    )
    assert too_low.status_code == 422

    client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={"kind": "short_answer", "prompt": "Explica más.", "points": "60"},
    )
    ok = client.post(
        f"/api/v1/evaluations/{evaluation_id}/publish", headers=people["teacher_headers"]
    )
    assert ok.status_code == 200, ok.text


def test_full_exam_flow_auto_and_manual_grading(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id
    evaluation_id = _create_exam_evaluation(client, people["teacher_headers"], course_id)

    single = client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={
            "kind": "single_choice", "prompt": "¿2+2?", "points": "40",
            "options": [{"label": "4", "is_correct": True}, {"label": "5", "is_correct": False}],
        },
    ).json()
    true_false = client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={
            "kind": "true_false", "prompt": "La Tierra es plana.", "points": "20",
            "correct_boolean": False,
        },
    ).json()
    short = client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={"kind": "short_answer", "prompt": "Explica la fotosíntesis.", "points": "40"},
    ).json()

    client.post(f"/api/v1/evaluations/{evaluation_id}/publish", headers=people["teacher_headers"])

    correct_option_id = next(o["id"] for o in single["options"] if o["is_correct"])
    false_option_id = next(o["id"] for o in true_false["options"] if o["label"] == "Falso")

    # El alumno no puede responder sin haber iniciado el intento.
    too_early = client.put(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me/answers/{single['id']}",
        headers=people["student_headers"],
        json={"option_ids": [correct_option_id]},
    )
    assert too_early.status_code == 422

    start_resp = client.post(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me/start", headers=people["student_headers"]
    )
    assert start_resp.status_code == 200, start_resp.text
    assert start_resp.json()["status"] == "in_progress"

    # Idempotente: un segundo "start" devuelve el mismo intento.
    again = client.post(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me/start", headers=people["student_headers"]
    )
    assert again.json()["id"] == start_resp.json()["id"]

    client.put(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me/answers/{single['id']}",
        headers=people["student_headers"],
        json={"option_ids": [correct_option_id]},
    )
    client.put(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me/answers/{true_false['id']}",
        headers=people["student_headers"],
        json={"option_ids": [false_option_id]},
    )
    client.put(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me/answers/{short['id']}",
        headers=people["student_headers"],
        json={"answer_text": "Las plantas convierten luz en energía."},
    )

    submit_resp = client.post(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me/submit", headers=people["student_headers"]
    )
    assert submit_resp.status_code == 200, submit_resp.text
    # Queda pendiente de calificar la de texto libre.
    assert submit_resp.json()["status"] == "submitted"
    assert submit_resp.json()["score"] is None

    # No se puede volver a enviar.
    resubmit = client.post(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me/submit", headers=people["student_headers"]
    )
    assert resubmit.status_code == 422

    # El docente revisa el intento.
    detail = client.get(
        f"/api/v1/evaluations/{evaluation_id}/attempts/{people['student_id']}",
        headers=people["teacher_headers"],
    )
    assert detail.status_code == 200
    body = detail.json()
    answers_by_question = {a["question_id"]: a for a in body["answers"]}
    assert answers_by_question[single["id"]]["points_awarded"] == "40.00"
    assert answers_by_question[true_false["id"]]["points_awarded"] == "20.00"
    assert answers_by_question[short["id"]]["points_awarded"] is None

    # Califica la pregunta de texto libre con una nota de 0 a 10 (igual que
    # cualquier otra nota del colegio): 7.5 sobre los 40 puntos que vale esa
    # pregunta -> 30.00 puntos.
    grade_resp = client.put(
        f"/api/v1/evaluations/{evaluation_id}/attempts/{people['student_id']}/answers/{short['id']}/grade",
        headers=people["teacher_headers"],
        json={"score": "7.5"},
    )
    assert grade_resp.status_code == 200, grade_resp.text
    assert grade_resp.json()["points_awarded"] == "30.00"

    final_detail = client.get(
        f"/api/v1/evaluations/{evaluation_id}/attempts/{people['student_id']}",
        headers=people["teacher_headers"],
    )
    final_attempt = final_detail.json()["attempt"]
    assert final_attempt["status"] == "graded"
    # (40 + 20 + 30) / 100 puntos posibles * 10 = 9.00
    assert final_attempt["score"] == "9.00"

    # La nota se registró automáticamente como EvaluationGrade, en borrador.
    grades = client.get(
        f"/api/v1/evaluations/{evaluation_id}/grades", headers=people["teacher_headers"]
    )
    assert len(grades.json()) == 1
    assert grades.json()[0]["score"] == "9.00"
    assert grades.json()[0]["status"] == "draft"

    # El alumno todavía no la ve (falta publicar las notas).
    student_grades = client.get(
        f"/api/v1/evaluations/{evaluation_id}/grades", headers=people["student_headers"]
    )
    assert student_grades.json() == []

    # Tampoco ve su puntaje por el propio intento, aunque ya esté calificado:
    # mismo criterio de "publicar notas" que una nota manual.
    own_attempt_before = client.get(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me", headers=people["student_headers"]
    )
    assert own_attempt_before.json()["attempt"]["status"] == "graded"
    assert own_attempt_before.json()["attempt"]["score"] is None
    assert all(a["points_awarded"] is None for a in own_attempt_before.json()["answers"])

    client.post(f"/api/v1/evaluations/{evaluation_id}/grades/publish", headers=people["teacher_headers"])

    own_attempt_after = client.get(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me", headers=people["student_headers"]
    )
    assert own_attempt_after.json()["attempt"]["score"] == "9.00"


def test_cannot_start_attempt_without_questions_or_before_publish(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id
    evaluation_id = _create_exam_evaluation(client, people["teacher_headers"], course_id)

    not_published = client.post(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me/start", headers=people["student_headers"]
    )
    assert not_published.status_code == 422

    client.post(f"/api/v1/evaluations/{evaluation_id}/publish", headers=people["teacher_headers"])

    no_questions = client.post(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me/start", headers=people["student_headers"]
    )
    assert no_questions.status_code == 422


def test_teacher_cannot_start_attempt(db_session, client, unique_suffix):
    f.ensure_role_catalog(db_session)
    school = f.create_school(db_session, f"Escuela {unique_suffix}")
    structure = f.create_academic_structure(db_session, school)
    people = _setup_course_with_teacher_and_student(db_session, school, structure, unique_suffix)
    course_id = structure["course"].id
    evaluation_id = _create_exam_evaluation(client, people["teacher_headers"], course_id)
    client.post(
        f"/api/v1/evaluations/{evaluation_id}/questions",
        headers=people["teacher_headers"],
        json={"kind": "short_answer", "prompt": "Explica.", "points": "100"},
    )
    client.post(f"/api/v1/evaluations/{evaluation_id}/publish", headers=people["teacher_headers"])

    rejected = client.post(
        f"/api/v1/evaluations/{evaluation_id}/attempts/me/start", headers=people["teacher_headers"]
    )
    assert rejected.status_code == 403
