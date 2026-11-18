"""Reglas de negocio de evaluaciones (sección nueva, "sección de evaluaciones en
los cursos").

Una evaluación cuelga de un curso puntual (a diferencia de la rúbrica, que
cuelga de la materia-grado) y puede o no contar para nota ("evaluada"/"no
evaluada"). Gestionar su ficha (crear/editar/publicar/eliminar) sigue el mismo
criterio de acceso que una tarea o una fecha de calendario
(`academics_service.require_course_access` + `ASSIGNMENT_MANAGE` a nivel de
permiso); registrar y publicar su nota sigue el mismo criterio que una nota de
rúbrica (`require_course_staff_access` + `grade:record`/`grade:publish`).

Si la evaluación está ligada a un criterio de la rúbrica del curso, registrar
su nota replica esa misma nota en el criterio ligado como un trigger
(`_sync_criterion_grade_from_evaluation`): la nota de la evaluación manda. El
criterio sincronizado conserva su propio estado borrador/publicado — eso lo
sigue controlando únicamente "Publicar notas del período" en la pestaña Notas,
nunca esta sincronización.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.errors import ConflictError, ForbiddenError, NotFoundError, UnprocessableError
from app.modules.academics import repository as academics_repo
from app.modules.academics import service as academics_service
from app.modules.academics.models import Course
from app.modules.evaluations import repository as evaluations_repo
from app.modules.evaluations.models import (
    Evaluation,
    EvaluationAnswer,
    EvaluationAnswerOption,
    EvaluationAttempt,
    EvaluationGrade,
    EvaluationGradeRevision,
    EvaluationQuestion,
    EvaluationQuestionOption,
)
from app.modules.evaluations.schemas import (
    EvaluationCreate,
    EvaluationQuestionCreate,
    EvaluationQuestionOptionCreate,
    EvaluationQuestionUpdate,
    EvaluationUpdate,
)
from app.modules.grading import repository as grading_repo
from app.modules.grading.models import CriterionGrade, CriterionGradeRevision
from app.modules.identity import repository as identity_repo
from app.modules.identity import service as identity_service
from app.modules.identity.models import StudentProfile


def _clean_name(name: str) -> str:
    return " ".join(name.strip().split())


def _require_course(db: Session, school_id: uuid.UUID, course_id: uuid.UUID) -> Course:
    course = academics_repo.get_course(db, school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    return course


def _require_evaluation(
    db: Session, school_id: uuid.UUID, evaluation_id: uuid.UUID
) -> tuple[Evaluation, Course]:
    evaluation = evaluations_repo.get_evaluation(db, school_id, evaluation_id)
    if evaluation is None:
        raise NotFoundError("La evaluación indicada no existe en este colegio.")
    course = _require_course(db, school_id, evaluation.course_id)
    return evaluation, course


def _own_or_linked_student_ids(
    db: Session, current: CurrentMembership, user_id: uuid.UUID
) -> set[uuid.UUID]:
    """Mismo cómputo que `grading/service.py::_own_or_linked_student_ids`."""
    student_ids: set[uuid.UUID] = set()
    if "student" in current.role_codes:
        profile = identity_repo.get_student_profile_by_user(db, current.school_id, user_id)
        if profile:
            student_ids.add(profile.id)
    if "guardian" in current.role_codes:
        links = identity_repo.get_active_guardian_links_for_user(db, current.school_id, user_id)
        for link in links:
            student_ids.add(link.student_id)
    return student_ids


def _validate_rubric_link(
    db: Session,
    school_id: uuid.UUID,
    course: Course,
    is_graded: bool,
    grading_period_id: uuid.UUID | None,
    rubric_criterion_id: uuid.UUID | None,
    *,
    exclude_evaluation_id: uuid.UUID | None = None,
) -> None:
    if rubric_criterion_id is None:
        return
    if not is_graded:
        raise UnprocessableError(
            'Solo una evaluación marcada como "evaluada" puede ligarse a un criterio de la rúbrica.'
        )
    criterion = grading_repo.get_criterion(db, school_id, rubric_criterion_id)
    if criterion is None:
        raise NotFoundError("El criterio de rúbrica indicado no existe en este colegio.")
    rubric = grading_repo.get_rubric(db, school_id, criterion.rubric_id)
    if rubric is None or rubric.subject_grade_level_id != course.subject_grade_level_id:
        raise UnprocessableError(
            "Este criterio no pertenece a la rúbrica de la materia-grado de este curso."
        )
    if grading_period_id is not None and grading_period_id != rubric.grading_period_id:
        raise UnprocessableError(
            "El período indicado no coincide con el período de la rúbrica de ese criterio."
        )
    existing = evaluations_repo.get_evaluation_by_course_criterion(
        db, school_id, course.id, rubric_criterion_id, exclude_id=exclude_evaluation_id
    )
    if existing is not None:
        raise ConflictError("Ese criterio ya está ligado a otra evaluación de este curso.")


def create_evaluation(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
    payload: EvaluationCreate,
    request_id: str | None,
) -> Evaluation:
    course = _require_course(db, current.school_id, course_id)
    academics_service.require_course_access(db, current, user_id, course)

    title = _clean_name(payload.title)
    if not title:
        raise UnprocessableError("El título no puede estar vacío.")

    _validate_rubric_link(
        db,
        current.school_id,
        course,
        payload.is_graded,
        payload.grading_period_id,
        payload.rubric_criterion_id,
    )

    evaluation = Evaluation(
        school_id=current.school_id,
        course_id=course_id,
        title=title,
        description=(payload.description or "").strip() or None,
        event_date=payload.event_date,
        is_graded=payload.is_graded,
        grading_period_id=payload.grading_period_id,
        rubric_criterion_id=payload.rubric_criterion_id,
        created_by_user_id=user_id,
    )
    db.add(evaluation)
    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="evaluation.create",
        target_type="evaluation",
        target_id=str(evaluation.id),
        request_id=request_id,
    )
    db.commit()
    db.refresh(evaluation)
    return evaluation


def update_evaluation(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
    payload: EvaluationUpdate,
    request_id: str | None,
) -> Evaluation:
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    academics_service.require_course_access(db, current, user_id, course)

    data = payload.model_dump(exclude_unset=True)

    if "title" in data:
        clean_title = _clean_name(data["title"])
        if not clean_title:
            raise UnprocessableError("El título no puede estar vacío.")
        data["title"] = clean_title
    if "description" in data:
        data["description"] = (data["description"] or "").strip() or None

    if {"rubric_criterion_id", "is_graded", "grading_period_id"} & data.keys():
        next_is_graded = data.get("is_graded", evaluation.is_graded)
        next_period = data.get("grading_period_id", evaluation.grading_period_id)
        next_criterion = data.get("rubric_criterion_id", evaluation.rubric_criterion_id)
        _validate_rubric_link(
            db,
            current.school_id,
            course,
            next_is_graded,
            next_period,
            next_criterion,
            exclude_evaluation_id=evaluation.id,
        )

    for field, value in data.items():
        setattr(evaluation, field, value)

    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="evaluation.update",
        target_type="evaluation",
        target_id=str(evaluation.id),
        request_id=request_id,
    )
    db.commit()
    db.refresh(evaluation)
    return evaluation


EXAM_TOTAL_POINTS = Decimal("100")


def publish_evaluation(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
    request_id: str | None,
) -> Evaluation:
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    academics_service.require_course_access(db, current, user_id, course)
    if evaluation.status != "published":
        questions = evaluations_repo.list_questions_for_evaluation(
            db, current.school_id, evaluation.id
        )
        if questions:
            total_points = sum((q.points for q in questions), Decimal("0"))
            if total_points != EXAM_TOTAL_POINTS:
                raise UnprocessableError(
                    "La suma de los puntos de las preguntas debe ser 100 "
                    f"(actual: {total_points})."
                )
        evaluation.status = "published"
        identity_service.record_audit_event(
            db,
            school_id=current.school_id,
            actor_id=user_id,
            action="evaluation.publish",
            target_type="evaluation",
            target_id=str(evaluation.id),
            request_id=request_id,
        )
        db.commit()
        db.refresh(evaluation)
    return evaluation


def delete_evaluation(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
    request_id: str | None,
) -> None:
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    academics_service.require_course_access(db, current, user_id, course)
    if evaluations_repo.has_any_grade_for_evaluation(db, current.school_id, evaluation.id):
        raise UnprocessableError(
            "No se puede eliminar: ya hay notas registradas en esta evaluación."
        )

    db.delete(evaluation)
    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="evaluation.delete",
        target_type="evaluation",
        target_id=str(evaluation_id),
        request_id=request_id,
    )
    db.commit()


def list_evaluations(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, course_id: uuid.UUID
) -> list[Evaluation]:
    course = _require_course(db, current.school_id, course_id)
    academics_service.require_course_access(db, current, user_id, course)
    rows = evaluations_repo.list_evaluations_for_course(db, current.school_id, course_id)

    is_staff = {"school_admin", "coordinator"} & current.role_codes or (
        "teacher" in current.role_codes
        and academics_repo.is_teacher_of_course(db, course_id, user_id)
    )
    if is_staff:
        return rows
    return [row for row in rows if row.status == "published"]


def _sync_criterion_grade_from_evaluation(
    db: Session,
    school_id: uuid.UUID,
    course_id: uuid.UUID,
    student_id: uuid.UUID,
    rubric_criterion_id: uuid.UUID,
    nota: Decimal,
    user_id: uuid.UUID,
    request_id: str | None,
) -> None:
    """Replica la nota de la evaluación en el criterio ligado, como un trigger:
    la nota de la evaluación manda, no se decide por separado en la cuadrícula
    de notas. No toca el estado borrador/publicado del criterio."""
    criterion = grading_repo.get_criterion(db, school_id, rubric_criterion_id)
    if criterion is None:
        return  # el criterio se eliminó después de ligarse; nada que sincronizar

    points = (nota / Decimal(10) * criterion.max_points).quantize(Decimal("0.01"))

    existing = grading_repo.get_criterion_grade(db, course_id, student_id, rubric_criterion_id)
    if existing is not None:
        revision_number = grading_repo.next_revision_number(db, existing.id)
        db.add(
            CriterionGradeRevision(
                criterion_grade_id=existing.id,
                revision_number=revision_number,
                score=existing.score,
                changed_by_user_id=user_id,
            )
        )
        existing.score = points
        existing.recorded_by_user_id = user_id
        criterion_grade = existing
    else:
        criterion_grade = CriterionGrade(
            school_id=school_id,
            course_id=course_id,
            student_id=student_id,
            rubric_criterion_id=rubric_criterion_id,
            score=points,
            recorded_by_user_id=user_id,
        )
        db.add(criterion_grade)

    db.flush()
    identity_service.record_audit_event(
        db,
        school_id=school_id,
        actor_id=user_id,
        action="criterion_grade.sync_from_evaluation",
        target_type="criterion_grade",
        target_id=str(criterion_grade.id),
        request_id=request_id,
    )


def _upsert_evaluation_grade(
    db: Session,
    school_id: uuid.UUID,
    course: Course,
    evaluation: Evaluation,
    student_id: uuid.UUID,
    score: Decimal,
    user_id: uuid.UUID,
    request_id: str | None,
) -> EvaluationGrade:
    """Crea/actualiza la nota 0-10 de un alumno en una evaluación y, si está
    ligada a un criterio de rúbrica, la sincroniza — usado tanto al registrarla
    a mano (`record_evaluation_grade`) como al autocalificar un intento de
    examen (`_maybe_finalize_attempt`). No valida permisos ni rango: eso lo hace
    cada llamador según su propio contexto."""
    existing = evaluations_repo.get_evaluation_grade(db, evaluation.id, student_id)
    if existing is not None:
        revision_number = evaluations_repo.next_revision_number(db, existing.id)
        db.add(
            EvaluationGradeRevision(
                evaluation_grade_id=existing.id,
                revision_number=revision_number,
                score=existing.score,
                changed_by_user_id=user_id,
            )
        )
        existing.score = score
        existing.recorded_by_user_id = user_id
        evaluation_grade = existing
    else:
        evaluation_grade = EvaluationGrade(
            school_id=school_id,
            evaluation_id=evaluation.id,
            course_id=course.id,
            student_id=student_id,
            score=score,
            recorded_by_user_id=user_id,
        )
        db.add(evaluation_grade)

    db.flush()
    identity_service.record_audit_event(
        db,
        school_id=school_id,
        actor_id=user_id,
        action="evaluation_grade.record",
        target_type="evaluation_grade",
        target_id=str(evaluation_grade.id),
        request_id=request_id,
    )

    if evaluation.rubric_criterion_id is not None:
        _sync_criterion_grade_from_evaluation(
            db,
            school_id,
            course.id,
            student_id,
            evaluation.rubric_criterion_id,
            score,
            user_id,
            request_id,
        )
    return evaluation_grade


def record_evaluation_grade(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
    student_id: uuid.UUID,
    score: Decimal,
    request_id: str | None,
) -> EvaluationGrade:
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    academics_service.require_course_staff_access(db, current, user_id, course)

    if not evaluation.is_graded:
        raise UnprocessableError("Esta evaluación no es evaluada; no se le puede registrar nota.")
    if not academics_repo.is_student_enrolled_in_course(db, course.id, student_id):
        raise UnprocessableError("El alumno indicado no está matriculado en este curso.")
    if score < 0 or score > 10:
        raise UnprocessableError("La nota debe estar entre 0 y 10.")

    evaluation_grade = _upsert_evaluation_grade(
        db, current.school_id, course, evaluation, student_id, score, user_id, request_id
    )
    db.commit()
    db.refresh(evaluation_grade)
    return evaluation_grade


def list_evaluation_grades(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, evaluation_id: uuid.UUID
) -> list[EvaluationGrade]:
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    academics_service.require_course_access(db, current, user_id, course)
    rows = evaluations_repo.list_grades_for_evaluation(db, current.school_id, evaluation_id)

    is_staff = {"school_admin", "coordinator"} & current.role_codes or (
        "teacher" in current.role_codes
        and academics_repo.is_teacher_of_course(db, course.id, user_id)
    )
    if is_staff:
        return rows

    own_student_ids = _own_or_linked_student_ids(db, current, user_id)
    return [
        row for row in rows if row.status == "published" and row.student_id in own_student_ids
    ]


def publish_evaluation_grades(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
    request_id: str | None,
) -> list[EvaluationGrade]:
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    academics_service.require_course_staff_access(db, current, user_id, course)

    rows = evaluations_repo.list_grades_for_evaluation(db, current.school_id, evaluation_id)
    changed = [row for row in rows if row.status != "published"]
    for row in changed:
        row.status = "published"
    if changed:
        identity_service.record_audit_event(
            db,
            school_id=current.school_id,
            actor_id=user_id,
            action="evaluation_grade.publish",
            target_type="evaluation",
            target_id=str(evaluation_id),
            request_id=request_id,
        )
        db.commit()
        for row in rows:
            db.refresh(row)
    return rows


# --- Banco de preguntas (estilo examen) ---


def _require_editable_evaluation(evaluation: Evaluation) -> None:
    if evaluation.status != "draft":
        raise UnprocessableError(
            "Solo se pueden editar las preguntas mientras la evaluación está en borrador."
        )


def _build_options_for_create(
    kind: str,
    options: list[EvaluationQuestionOptionCreate],
    correct_boolean: bool | None,
) -> list[EvaluationQuestionOptionCreate]:
    if kind == "short_answer":
        if options:
            raise UnprocessableError("Las preguntas de texto libre no llevan opciones.")
        return []
    if kind == "true_false":
        if options:
            raise UnprocessableError(
                'Las preguntas de verdadero/falso usan opciones fijas; no envíes "options".'
            )
        if correct_boolean is None:
            raise UnprocessableError("Indica si la respuesta correcta es verdadera o falsa.")
        return [
            EvaluationQuestionOptionCreate(label="Verdadero", is_correct=correct_boolean),
            EvaluationQuestionOptionCreate(label="Falso", is_correct=not correct_boolean),
        ]
    # single_choice / multiple_choice
    if len(options) < 2:
        raise UnprocessableError("Agrega al menos 2 opciones.")
    correct_count = sum(1 for o in options if o.is_correct)
    if correct_count == 0:
        raise UnprocessableError("Marca al menos una opción correcta.")
    if kind == "single_choice" and correct_count > 1:
        raise UnprocessableError(
            "Una pregunta de opción única solo puede tener una opción correcta."
        )
    return options


def create_question(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
    payload: EvaluationQuestionCreate,
    request_id: str | None,
) -> EvaluationQuestion:
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    academics_service.require_course_access(db, current, user_id, course)
    _require_editable_evaluation(evaluation)

    prompt = _clean_name(payload.prompt)
    if not prompt:
        raise UnprocessableError("El enunciado no puede estar vacío.")
    if payload.points <= 0:
        raise UnprocessableError("El puntaje debe ser mayor a cero.")

    options = _build_options_for_create(payload.kind, payload.options, payload.correct_boolean)

    sort_order = evaluations_repo.next_question_sort_order(db, current.school_id, evaluation_id)
    question = EvaluationQuestion(
        school_id=current.school_id,
        evaluation_id=evaluation_id,
        kind=payload.kind,
        prompt=prompt,
        points=payload.points,
        sort_order=sort_order,
    )
    db.add(question)
    db.flush()

    for idx, opt in enumerate(options):
        label = _clean_name(opt.label)
        if not label:
            raise UnprocessableError("El texto de cada opción no puede estar vacío.")
        db.add(
            EvaluationQuestionOption(
                school_id=current.school_id,
                question_id=question.id,
                label=label,
                is_correct=opt.is_correct,
                sort_order=idx,
            )
        )

    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="evaluation_question.create",
        target_type="evaluation_question",
        target_id=str(question.id),
        request_id=request_id,
    )
    db.commit()
    db.refresh(question)
    return question


def update_question(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    question_id: uuid.UUID,
    payload: EvaluationQuestionUpdate,
    request_id: str | None,
) -> EvaluationQuestion:
    question = evaluations_repo.get_question(db, current.school_id, question_id)
    if question is None:
        raise NotFoundError("La pregunta indicada no existe en este colegio.")
    evaluation, course = _require_evaluation(db, current.school_id, question.evaluation_id)
    academics_service.require_course_access(db, current, user_id, course)
    _require_editable_evaluation(evaluation)

    if payload.prompt is not None:
        clean_prompt = _clean_name(payload.prompt)
        if not clean_prompt:
            raise UnprocessableError("El enunciado no puede estar vacío.")
        question.prompt = clean_prompt
    if payload.points is not None:
        if payload.points <= 0:
            raise UnprocessableError("El puntaje debe ser mayor a cero.")
        question.points = payload.points
    if payload.sort_order is not None:
        question.sort_order = payload.sort_order

    if payload.options is not None or payload.correct_boolean is not None:
        options = _build_options_for_create(
            question.kind, payload.options or [], payload.correct_boolean
        )
        for existing_option in evaluations_repo.list_options_for_question(
            db, current.school_id, question.id
        ):
            db.delete(existing_option)
        db.flush()
        for idx, opt in enumerate(options):
            label = _clean_name(opt.label)
            if not label:
                raise UnprocessableError("El texto de cada opción no puede estar vacío.")
            db.add(
                EvaluationQuestionOption(
                    school_id=current.school_id,
                    question_id=question.id,
                    label=label,
                    is_correct=opt.is_correct,
                    sort_order=idx,
                )
            )

    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="evaluation_question.update",
        target_type="evaluation_question",
        target_id=str(question.id),
        request_id=request_id,
    )
    db.commit()
    db.refresh(question)
    return question


def archive_question(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    question_id: uuid.UUID,
    request_id: str | None,
) -> EvaluationQuestion:
    question = evaluations_repo.get_question(db, current.school_id, question_id)
    if question is None:
        raise NotFoundError("La pregunta indicada no existe en este colegio.")
    evaluation, course = _require_evaluation(db, current.school_id, question.evaluation_id)
    academics_service.require_course_access(db, current, user_id, course)
    _require_editable_evaluation(evaluation)

    question.status = "archived"
    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="evaluation_question.archive",
        target_type="evaluation_question",
        target_id=str(question.id),
        request_id=request_id,
    )
    db.commit()
    db.refresh(question)
    return question


def list_questions(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
) -> tuple[list[EvaluationQuestion], bool]:
    """Devuelve las preguntas activas y si quien pregunta puede ver cuál opción
    es correcta (solo quien administra el curso; nunca alumno/tutor, incluso
    revisando su propio intento ya calificado) — el router usa el segundo valor
    para decidir si serializa `is_correct` o lo oculta."""
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    academics_service.require_course_access(db, current, user_id, course)
    questions = evaluations_repo.list_questions_for_evaluation(db, current.school_id, evaluation_id)

    is_staff = bool({"school_admin", "coordinator"} & current.role_codes) or (
        "teacher" in current.role_codes
        and academics_repo.is_teacher_of_course(db, course.id, user_id)
    )
    return questions, is_staff


# --- Intentos y respuestas (el alumno presenta el examen) ---


def _require_own_student_profile_enrolled(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, course: Course
) -> StudentProfile:
    if "student" not in current.role_codes:
        raise ForbiddenError("Solo un alumno puede presentar esta evaluación.")
    profile = identity_repo.get_student_profile_by_user(db, current.school_id, user_id)
    if profile is None or not academics_repo.is_student_enrolled_in_course(
        db, course.id, profile.id
    ):
        raise ForbiddenError("No estás matriculado en el curso de esta evaluación.")
    return profile


def _maybe_finalize_attempt(
    db: Session,
    school_id: uuid.UUID,
    course: Course,
    evaluation: Evaluation,
    attempt: EvaluationAttempt,
    user_id: uuid.UUID,
    request_id: str | None,
) -> None:
    """Si todas las respuestas ya tienen puntaje (nada de texto libre
    pendiente), calcula la nota final 0-10 del intento y, si la evaluación
    cuenta para nota, la registra como `EvaluationGrade` — mismo cómputo que
    `_sync_criterion_grade_from_evaluation` (puntos obtenidos / puntos posibles
    * 10). Si queda algo pendiente de calificar a mano, el intento se queda en
    "submitted" hasta que `grade_short_answer` complete lo que falta."""
    answers = evaluations_repo.list_answers_for_attempt(db, school_id, attempt.id)
    if any(a.points_awarded is None for a in answers):
        attempt.status = "submitted"
        return

    questions = evaluations_repo.list_questions_for_evaluation(db, school_id, evaluation.id)
    total_possible = sum((q.points for q in questions), Decimal("0"))
    total_awarded = sum((a.points_awarded or Decimal("0") for a in answers), Decimal("0"))
    score = (
        (total_awarded / total_possible * Decimal(10)).quantize(Decimal("0.01"))
        if total_possible > 0
        else Decimal("0.00")
    )

    attempt.status = "graded"
    attempt.graded_at = datetime.now(UTC)
    attempt.score = score

    if evaluation.is_graded:
        _upsert_evaluation_grade(
            db, school_id, course, evaluation, attempt.student_id, score, user_id, request_id
        )


def start_attempt(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
    request_id: str | None,
) -> EvaluationAttempt:
    """Idempotente: si ya existe un intento (en curso, enviado o calificado) lo
    devuelve tal cual en vez de crear uno nuevo — no hay reintentos en esta
    entrega."""
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    profile = _require_own_student_profile_enrolled(db, current, user_id, course)

    if evaluation.status != "published":
        raise UnprocessableError("Esta evaluación todavía no está publicada.")

    existing = evaluations_repo.get_attempt(db, current.school_id, evaluation_id, profile.id)
    if existing is not None:
        return existing

    questions = evaluations_repo.list_questions_for_evaluation(db, current.school_id, evaluation_id)
    if not questions:
        raise UnprocessableError("Esta evaluación todavía no tiene preguntas configuradas.")

    attempt = EvaluationAttempt(
        school_id=current.school_id, evaluation_id=evaluation_id, student_id=profile.id
    )
    db.add(attempt)
    db.flush()
    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="evaluation_attempt.start",
        target_type="evaluation_attempt",
        target_id=str(attempt.id),
        request_id=request_id,
    )
    db.commit()
    db.refresh(attempt)
    return attempt


def get_my_attempt(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
) -> tuple[EvaluationAttempt, list[EvaluationAnswer], bool] | None:
    """El tercer valor (`grade_visible`) dice si el router debe mostrar
    puntajes/nota al alumno: mismo criterio que una nota manual — nunca antes
    de que quien administra el curso publique la nota ("Publicar notas"),
    aunque el examen ya esté autocalificado. Si la evaluación no es evaluada
    (práctica), no aplica ningún control y siempre es visible."""
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    profile = _require_own_student_profile_enrolled(db, current, user_id, course)
    attempt = evaluations_repo.get_attempt(db, current.school_id, evaluation_id, profile.id)
    if attempt is None:
        return None
    answers = evaluations_repo.list_answers_for_attempt(db, current.school_id, attempt.id)

    grade_visible = True
    if evaluation.is_graded:
        grade = evaluations_repo.get_evaluation_grade(db, evaluation.id, profile.id)
        grade_visible = grade is not None and grade.status == "published"

    return attempt, answers, grade_visible


def save_answer(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
    question_id: uuid.UUID,
    option_ids: list[uuid.UUID],
    answer_text: str | None,
    request_id: str | None,
) -> EvaluationAnswer:
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    profile = _require_own_student_profile_enrolled(db, current, user_id, course)

    attempt = evaluations_repo.get_attempt(db, current.school_id, evaluation_id, profile.id)
    if attempt is None or attempt.status != "in_progress":
        raise UnprocessableError("No hay un intento en curso para esta evaluación.")

    question = evaluations_repo.get_question(db, current.school_id, question_id)
    if (
        question is None
        or question.evaluation_id != evaluation_id
        or question.status != "active"
    ):
        raise NotFoundError("La pregunta indicada no existe en esta evaluación.")

    options = evaluations_repo.list_options_for_question(db, current.school_id, question.id)
    valid_option_ids = {o.id for o in options}

    if question.kind == "short_answer":
        if option_ids:
            raise UnprocessableError("Las preguntas de texto libre no llevan opciones.")
    else:
        if not set(option_ids) <= valid_option_ids:
            raise UnprocessableError("Una de las opciones enviadas no pertenece a esta pregunta.")
        if question.kind in ("single_choice", "true_false") and len(option_ids) > 1:
            raise UnprocessableError("Esta pregunta solo admite una opción seleccionada.")
        if len(set(option_ids)) != len(option_ids):
            raise UnprocessableError("No repitas la misma opción.")

    answer = evaluations_repo.get_answer(db, current.school_id, attempt.id, question.id)
    if answer is None:
        answer = EvaluationAnswer(
            school_id=current.school_id, attempt_id=attempt.id, question_id=question.id
        )
        db.add(answer)
        db.flush()

    answer.answer_text = (
        (answer_text or "").strip() or None if question.kind == "short_answer" else None
    )

    evaluations_repo.clear_selected_options(db, answer.id)
    db.flush()
    if question.kind != "short_answer":
        for option_id in option_ids:
            db.add(
                EvaluationAnswerOption(
                    school_id=current.school_id, answer_id=answer.id, option_id=option_id
                )
            )

    db.commit()
    db.refresh(answer)
    return answer


def submit_attempt(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
    request_id: str | None,
) -> EvaluationAttempt:
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    profile = _require_own_student_profile_enrolled(db, current, user_id, course)

    attempt = evaluations_repo.get_attempt(db, current.school_id, evaluation_id, profile.id)
    if attempt is None:
        raise NotFoundError("No existe un intento para esta evaluación.")
    if attempt.status != "in_progress":
        raise UnprocessableError("Este intento ya fue enviado.")

    questions = evaluations_repo.list_questions_for_evaluation(db, current.school_id, evaluation_id)
    for question in questions:
        answer = evaluations_repo.get_answer(db, current.school_id, attempt.id, question.id)
        if answer is None:
            answer = EvaluationAnswer(
                school_id=current.school_id, attempt_id=attempt.id, question_id=question.id
            )
            db.add(answer)
            db.flush()

        if question.kind == "short_answer":
            if not (answer.answer_text or "").strip():
                answer.points_awarded = Decimal("0")
            # si hay texto, queda pendiente de calificación manual (points_awarded None)
        else:
            options = evaluations_repo.list_options_for_question(
                db, current.school_id, question.id
            )
            correct_ids = {o.id for o in options if o.is_correct}
            selected_ids = set(
                evaluations_repo.list_selected_option_ids(db, current.school_id, answer.id)
            )
            answer.points_awarded = question.points if selected_ids == correct_ids else Decimal("0")

    attempt.submitted_at = datetime.now(UTC)
    db.flush()
    _maybe_finalize_attempt(db, current.school_id, course, evaluation, attempt, user_id, request_id)

    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="evaluation_attempt.submit",
        target_type="evaluation_attempt",
        target_id=str(attempt.id),
        request_id=request_id,
    )
    db.commit()
    db.refresh(attempt)
    return attempt


def list_attempts(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
) -> list[EvaluationAttempt]:
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    academics_service.require_course_staff_access(db, current, user_id, course)
    return evaluations_repo.list_attempts_for_evaluation(db, current.school_id, evaluation_id)


def get_attempt_detail_for_staff(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
    student_id: uuid.UUID,
) -> tuple[EvaluationAttempt, list[EvaluationAnswer]]:
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    academics_service.require_course_staff_access(db, current, user_id, course)
    attempt = evaluations_repo.get_attempt(db, current.school_id, evaluation_id, student_id)
    if attempt is None:
        raise NotFoundError("El alumno indicado no tiene un intento en esta evaluación.")
    answers = evaluations_repo.list_answers_for_attempt(db, current.school_id, attempt.id)
    return attempt, answers


def grade_short_answer(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    evaluation_id: uuid.UUID,
    student_id: uuid.UUID,
    question_id: uuid.UUID,
    score: Decimal,
    request_id: str | None,
) -> EvaluationAnswer:
    """`score` es una nota de 0 a 10 (misma convención que el resto del
    colegio), no los puntos directos de la pregunta: se convierte a los puntos
    que vale esa pregunta dentro del examen (`question.points`, parte de los
    100 totales) con la misma fórmula que
    `_sync_criterion_grade_from_evaluation` (score / 10 * puntos de la
    pregunta)."""
    evaluation, course = _require_evaluation(db, current.school_id, evaluation_id)
    academics_service.require_course_staff_access(db, current, user_id, course)

    question = evaluations_repo.get_question(db, current.school_id, question_id)
    if question is None or question.evaluation_id != evaluation.id:
        raise NotFoundError("La pregunta indicada no existe en esta evaluación.")
    if question.kind != "short_answer":
        raise UnprocessableError("Solo las preguntas de texto libre se califican manualmente.")
    if score < 0 or score > 10:
        raise UnprocessableError("La nota debe estar entre 0 y 10.")

    attempt = evaluations_repo.get_attempt(db, current.school_id, evaluation_id, student_id)
    if attempt is None:
        raise NotFoundError("El alumno indicado no tiene un intento en esta evaluación.")
    if attempt.status == "in_progress":
        raise UnprocessableError("El alumno todavía no ha enviado su intento.")

    answer = evaluations_repo.get_answer(db, current.school_id, attempt.id, question_id)
    if answer is None:
        raise NotFoundError("No hay respuesta registrada para esa pregunta.")

    answer.points_awarded = (score / Decimal(10) * question.points).quantize(Decimal("0.01"))
    db.flush()
    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="evaluation_answer.grade",
        target_type="evaluation_answer",
        target_id=str(answer.id),
        request_id=request_id,
    )

    if attempt.status == "submitted":
        _maybe_finalize_attempt(
            db, current.school_id, course, evaluation, attempt, user_id, request_id
        )

    db.commit()
    db.refresh(answer)
    return answer
