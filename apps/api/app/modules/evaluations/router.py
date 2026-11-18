from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, get_current_user, require_permission
from app.core.permissions import (
    ASSIGNMENT_MANAGE,
    COURSE_READ,
    GRADE_PUBLISH,
    GRADE_RECORD,
    SUBMISSION_CREATE,
)
from app.db.session import get_db
from app.modules.evaluations import repository as evaluations_repo
from app.modules.evaluations import service as evaluations_service
from app.modules.evaluations.models import (
    Evaluation,
    EvaluationAnswer,
    EvaluationAttempt,
    EvaluationGrade,
)
from app.modules.evaluations.schemas import (
    EvaluationAnswerOut,
    EvaluationAnswerSubmit,
    EvaluationAttemptDetailOut,
    EvaluationAttemptOut,
    EvaluationCreate,
    EvaluationGradeOut,
    EvaluationGradeShortAnswer,
    EvaluationGradeUpsert,
    EvaluationOut,
    EvaluationQuestionCreate,
    EvaluationQuestionOptionOut,
    EvaluationQuestionOut,
    EvaluationQuestionUpdate,
    EvaluationUpdate,
)
from app.modules.identity.models import User

router = APIRouter(tags=["evaluations"])


def _answer_out(db: Session, school_id: uuid.UUID, answer: EvaluationAnswer) -> EvaluationAnswerOut:
    option_ids = evaluations_repo.list_selected_option_ids(db, school_id, answer.id)
    return EvaluationAnswerOut(
        id=answer.id,
        attempt_id=answer.attempt_id,
        question_id=answer.question_id,
        answer_text=answer.answer_text,
        points_awarded=answer.points_awarded,
        option_ids=list(option_ids),
    )


@router.post("/courses/{course_id}/evaluations", response_model=EvaluationOut)
def create_evaluation(
    course_id: uuid.UUID,
    payload: EvaluationCreate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ASSIGNMENT_MANAGE)),
) -> Evaluation:
    return evaluations_service.create_evaluation(
        db, current, user.id, course_id, payload, request.state.request_id
    )


@router.get("/courses/{course_id}/evaluations", response_model=list[EvaluationOut])
def list_evaluations(
    course_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[Evaluation]:
    return evaluations_service.list_evaluations(db, current, user.id, course_id)


@router.patch("/evaluations/{evaluation_id}", response_model=EvaluationOut)
def update_evaluation(
    evaluation_id: uuid.UUID,
    payload: EvaluationUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ASSIGNMENT_MANAGE)),
) -> Evaluation:
    return evaluations_service.update_evaluation(
        db, current, user.id, evaluation_id, payload, request.state.request_id
    )


@router.post("/evaluations/{evaluation_id}/publish", response_model=EvaluationOut)
def publish_evaluation(
    evaluation_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ASSIGNMENT_MANAGE)),
) -> Evaluation:
    return evaluations_service.publish_evaluation(
        db, current, user.id, evaluation_id, request.state.request_id
    )


@router.delete("/evaluations/{evaluation_id}", status_code=204, response_model=None)
def delete_evaluation(
    evaluation_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ASSIGNMENT_MANAGE)),
) -> None:
    evaluations_service.delete_evaluation(
        db, current, user.id, evaluation_id, request.state.request_id
    )


@router.put(
    "/evaluations/{evaluation_id}/students/{student_id}/grade",
    response_model=EvaluationGradeOut,
)
def record_evaluation_grade(
    evaluation_id: uuid.UUID,
    student_id: uuid.UUID,
    payload: EvaluationGradeUpsert,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(GRADE_RECORD)),
) -> EvaluationGrade:
    return evaluations_service.record_evaluation_grade(
        db, current, user.id, evaluation_id, student_id, payload.score, request.state.request_id
    )


@router.get("/evaluations/{evaluation_id}/grades", response_model=list[EvaluationGradeOut])
def list_evaluation_grades(
    evaluation_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[EvaluationGrade]:
    return evaluations_service.list_evaluation_grades(db, current, user.id, evaluation_id)


@router.post(
    "/evaluations/{evaluation_id}/grades/publish", response_model=list[EvaluationGradeOut]
)
def publish_evaluation_grades(
    evaluation_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(GRADE_PUBLISH)),
) -> list[EvaluationGrade]:
    return evaluations_service.publish_evaluation_grades(
        db, current, user.id, evaluation_id, request.state.request_id
    )


# --- Banco de preguntas (estilo examen) ---


@router.post("/evaluations/{evaluation_id}/questions", response_model=EvaluationQuestionOut)
def create_question(
    evaluation_id: uuid.UUID,
    payload: EvaluationQuestionCreate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ASSIGNMENT_MANAGE)),
) -> EvaluationQuestionOut:
    question = evaluations_service.create_question(
        db, current, user.id, evaluation_id, payload, request.state.request_id
    )
    options = evaluations_repo.list_options_for_question(db, current.school_id, question.id)
    return EvaluationQuestionOut.model_validate(question).model_copy(
        update={"options": [EvaluationQuestionOptionOut.model_validate(o) for o in options]}
    )


@router.get("/evaluations/{evaluation_id}/questions", response_model=list[EvaluationQuestionOut])
def list_questions(
    evaluation_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[EvaluationQuestionOut]:
    questions, is_staff = evaluations_service.list_questions(db, current, user.id, evaluation_id)
    out = []
    for question in questions:
        options = evaluations_repo.list_options_for_question(db, current.school_id, question.id)
        option_rows = [EvaluationQuestionOptionOut.model_validate(o) for o in options]
        if not is_staff:
            # El alumno/tutor nunca ve cuál opción es la correcta, ni antes ni
            # después de presentar el examen — solo su puntaje final.
            option_rows = [row.model_copy(update={"is_correct": False}) for row in option_rows]
        out.append(
            EvaluationQuestionOut.model_validate(question).model_copy(
                update={"options": option_rows}
            )
        )
    return out


@router.patch("/evaluations/questions/{question_id}", response_model=EvaluationQuestionOut)
def update_question(
    question_id: uuid.UUID,
    payload: EvaluationQuestionUpdate,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ASSIGNMENT_MANAGE)),
) -> EvaluationQuestionOut:
    question = evaluations_service.update_question(
        db, current, user.id, question_id, payload, request.state.request_id
    )
    options = evaluations_repo.list_options_for_question(db, current.school_id, question.id)
    return EvaluationQuestionOut.model_validate(question).model_copy(
        update={"options": [EvaluationQuestionOptionOut.model_validate(o) for o in options]}
    )


@router.post("/evaluations/questions/{question_id}/archive", response_model=EvaluationQuestionOut)
def archive_question(
    question_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ASSIGNMENT_MANAGE)),
) -> EvaluationQuestionOut:
    question = evaluations_service.archive_question(
        db, current, user.id, question_id, request.state.request_id
    )
    return EvaluationQuestionOut.model_validate(question).model_copy(update={"options": []})


# --- El alumno presenta el examen ---


@router.post("/evaluations/{evaluation_id}/attempts/me/start", response_model=EvaluationAttemptOut)
def start_my_attempt(
    evaluation_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(SUBMISSION_CREATE)),
) -> EvaluationAttempt:
    return evaluations_service.start_attempt(
        db, current, user.id, evaluation_id, request.state.request_id
    )


@router.get(
    "/evaluations/{evaluation_id}/attempts/me",
    response_model=EvaluationAttemptDetailOut | None,
)
def get_my_attempt(
    evaluation_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(SUBMISSION_CREATE)),
) -> EvaluationAttemptDetailOut | None:
    result = evaluations_service.get_my_attempt(db, current, user.id, evaluation_id)
    if result is None:
        return None
    attempt, answers, grade_visible = result
    attempt_out = EvaluationAttemptOut.model_validate(attempt)
    answer_rows = [_answer_out(db, current.school_id, a) for a in answers]
    if not grade_visible:
        # Mismo criterio que una nota manual: el puntaje no se ve hasta que se
        # publique, aunque el examen ya esté calificado (ver
        # evaluations/service.py::get_my_attempt).
        attempt_out = attempt_out.model_copy(update={"score": None})
        answer_rows = [row.model_copy(update={"points_awarded": None}) for row in answer_rows]
    return EvaluationAttemptDetailOut(attempt=attempt_out, answers=answer_rows)


@router.put(
    "/evaluations/{evaluation_id}/attempts/me/answers/{question_id}",
    response_model=EvaluationAnswerOut,
)
def save_my_answer(
    evaluation_id: uuid.UUID,
    question_id: uuid.UUID,
    payload: EvaluationAnswerSubmit,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(SUBMISSION_CREATE)),
) -> EvaluationAnswerOut:
    answer = evaluations_service.save_answer(
        db,
        current,
        user.id,
        evaluation_id,
        question_id,
        payload.option_ids,
        payload.answer_text,
        request.state.request_id,
    )
    return _answer_out(db, current.school_id, answer)


@router.post(
    "/evaluations/{evaluation_id}/attempts/me/submit", response_model=EvaluationAttemptOut
)
def submit_my_attempt(
    evaluation_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(SUBMISSION_CREATE)),
) -> EvaluationAttempt:
    return evaluations_service.submit_attempt(
        db, current, user.id, evaluation_id, request.state.request_id
    )


# --- Revisión del docente/admin ---


@router.get("/evaluations/{evaluation_id}/attempts", response_model=list[EvaluationAttemptOut])
def list_attempts(
    evaluation_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[EvaluationAttempt]:
    return evaluations_service.list_attempts(db, current, user.id, evaluation_id)


@router.get(
    "/evaluations/{evaluation_id}/attempts/{student_id}",
    response_model=EvaluationAttemptDetailOut,
)
def get_attempt_detail(
    evaluation_id: uuid.UUID,
    student_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> EvaluationAttemptDetailOut:
    attempt, answers = evaluations_service.get_attempt_detail_for_staff(
        db, current, user.id, evaluation_id, student_id
    )
    return EvaluationAttemptDetailOut(
        attempt=EvaluationAttemptOut.model_validate(attempt),
        answers=[_answer_out(db, current.school_id, a) for a in answers],
    )


@router.put(
    "/evaluations/{evaluation_id}/attempts/{student_id}/answers/{question_id}/grade",
    response_model=EvaluationAnswerOut,
)
def grade_short_answer(
    evaluation_id: uuid.UUID,
    student_id: uuid.UUID,
    question_id: uuid.UUID,
    payload: EvaluationGradeShortAnswer,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(GRADE_RECORD)),
) -> EvaluationAnswerOut:
    answer = evaluations_service.grade_short_answer(
        db,
        current,
        user.id,
        evaluation_id,
        student_id,
        question_id,
        payload.score,
        request.state.request_id,
    )
    return _answer_out(db, current.school_id, answer)
