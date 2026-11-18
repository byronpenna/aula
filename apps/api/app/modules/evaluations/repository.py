from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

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


def get_evaluation(
    db: Session, school_id: uuid.UUID, evaluation_id: uuid.UUID
) -> Evaluation | None:
    stmt = select(Evaluation).where(
        Evaluation.id == evaluation_id, Evaluation.school_id == school_id
    )
    return db.execute(stmt).scalar_one_or_none()


def list_evaluations_for_course(
    db: Session, school_id: uuid.UUID, course_id: uuid.UUID
) -> list[Evaluation]:
    stmt = (
        select(Evaluation)
        .where(Evaluation.school_id == school_id, Evaluation.course_id == course_id)
        .order_by(Evaluation.event_date.is_(None), Evaluation.event_date, Evaluation.created_at)
    )
    return list(db.execute(stmt).scalars().all())


def get_evaluation_by_course_criterion(
    db: Session,
    school_id: uuid.UUID,
    course_id: uuid.UUID,
    rubric_criterion_id: uuid.UUID,
    *,
    exclude_id: uuid.UUID | None = None,
) -> Evaluation | None:
    stmt = select(Evaluation).where(
        Evaluation.school_id == school_id,
        Evaluation.course_id == course_id,
        Evaluation.rubric_criterion_id == rubric_criterion_id,
    )
    if exclude_id is not None:
        stmt = stmt.where(Evaluation.id != exclude_id)
    return db.execute(stmt).scalar_one_or_none()


def has_any_grade_for_evaluation(
    db: Session, school_id: uuid.UUID, evaluation_id: uuid.UUID
) -> bool:
    stmt = (
        select(EvaluationGrade.id)
        .where(
            EvaluationGrade.school_id == school_id,
            EvaluationGrade.evaluation_id == evaluation_id,
        )
        .limit(1)
    )
    return db.execute(stmt).scalar_one_or_none() is not None


def get_evaluation_grade(
    db: Session, evaluation_id: uuid.UUID, student_id: uuid.UUID
) -> EvaluationGrade | None:
    stmt = select(EvaluationGrade).where(
        EvaluationGrade.evaluation_id == evaluation_id, EvaluationGrade.student_id == student_id
    )
    return db.execute(stmt).scalar_one_or_none()


def list_grades_for_evaluation(
    db: Session, school_id: uuid.UUID, evaluation_id: uuid.UUID
) -> list[EvaluationGrade]:
    stmt = select(EvaluationGrade).where(
        EvaluationGrade.school_id == school_id, EvaluationGrade.evaluation_id == evaluation_id
    )
    return list(db.execute(stmt).scalars().all())


def next_revision_number(db: Session, evaluation_grade_id: uuid.UUID) -> int:
    stmt = (
        select(EvaluationGradeRevision.revision_number)
        .where(EvaluationGradeRevision.evaluation_grade_id == evaluation_grade_id)
        .order_by(EvaluationGradeRevision.revision_number.desc())
    )
    last = db.execute(stmt).scalars().first()
    return (last or 0) + 1


# --- Preguntas ---


def list_questions_for_evaluation(
    db: Session, school_id: uuid.UUID, evaluation_id: uuid.UUID, *, include_archived: bool = False
) -> list[EvaluationQuestion]:
    stmt = select(EvaluationQuestion).where(
        EvaluationQuestion.school_id == school_id,
        EvaluationQuestion.evaluation_id == evaluation_id,
    )
    if not include_archived:
        stmt = stmt.where(EvaluationQuestion.status == "active")
    return list(db.execute(stmt.order_by(EvaluationQuestion.sort_order)).scalars().all())


def get_question(
    db: Session, school_id: uuid.UUID, question_id: uuid.UUID
) -> EvaluationQuestion | None:
    stmt = select(EvaluationQuestion).where(
        EvaluationQuestion.id == question_id, EvaluationQuestion.school_id == school_id
    )
    return db.execute(stmt).scalar_one_or_none()


def next_question_sort_order(db: Session, school_id: uuid.UUID, evaluation_id: uuid.UUID) -> int:
    stmt = select(EvaluationQuestion.sort_order).where(
        EvaluationQuestion.school_id == school_id, EvaluationQuestion.evaluation_id == evaluation_id
    ).order_by(EvaluationQuestion.sort_order.desc())
    last = db.execute(stmt).scalars().first()
    return (last if last is not None else -1) + 1


def list_options_for_question(
    db: Session, school_id: uuid.UUID, question_id: uuid.UUID
) -> list[EvaluationQuestionOption]:
    stmt = (
        select(EvaluationQuestionOption)
        .where(
            EvaluationQuestionOption.school_id == school_id,
            EvaluationQuestionOption.question_id == question_id,
        )
        .order_by(EvaluationQuestionOption.sort_order)
    )
    return list(db.execute(stmt).scalars().all())


def get_option(
    db: Session, school_id: uuid.UUID, option_id: uuid.UUID
) -> EvaluationQuestionOption | None:
    stmt = select(EvaluationQuestionOption).where(
        EvaluationQuestionOption.id == option_id, EvaluationQuestionOption.school_id == school_id
    )
    return db.execute(stmt).scalar_one_or_none()


def next_option_sort_order(db: Session, school_id: uuid.UUID, question_id: uuid.UUID) -> int:
    stmt = select(EvaluationQuestionOption.sort_order).where(
        EvaluationQuestionOption.school_id == school_id,
        EvaluationQuestionOption.question_id == question_id,
    ).order_by(EvaluationQuestionOption.sort_order.desc())
    last = db.execute(stmt).scalars().first()
    return (last if last is not None else -1) + 1


def has_any_attempt_for_evaluation(
    db: Session, school_id: uuid.UUID, evaluation_id: uuid.UUID
) -> bool:
    stmt = (
        select(EvaluationAttempt.id)
        .where(
            EvaluationAttempt.school_id == school_id,
            EvaluationAttempt.evaluation_id == evaluation_id,
        )
        .limit(1)
    )
    return db.execute(stmt).scalar_one_or_none() is not None


# --- Intentos y respuestas ---


def get_attempt(
    db: Session, school_id: uuid.UUID, evaluation_id: uuid.UUID, student_id: uuid.UUID
) -> EvaluationAttempt | None:
    stmt = select(EvaluationAttempt).where(
        EvaluationAttempt.school_id == school_id,
        EvaluationAttempt.evaluation_id == evaluation_id,
        EvaluationAttempt.student_id == student_id,
    )
    return db.execute(stmt).scalar_one_or_none()


def get_attempt_by_id(
    db: Session, school_id: uuid.UUID, attempt_id: uuid.UUID
) -> EvaluationAttempt | None:
    stmt = select(EvaluationAttempt).where(
        EvaluationAttempt.id == attempt_id, EvaluationAttempt.school_id == school_id
    )
    return db.execute(stmt).scalar_one_or_none()


def list_attempts_for_evaluation(
    db: Session, school_id: uuid.UUID, evaluation_id: uuid.UUID
) -> list[EvaluationAttempt]:
    stmt = select(EvaluationAttempt).where(
        EvaluationAttempt.school_id == school_id, EvaluationAttempt.evaluation_id == evaluation_id
    )
    return list(db.execute(stmt).scalars().all())


def get_answer(
    db: Session, school_id: uuid.UUID, attempt_id: uuid.UUID, question_id: uuid.UUID
) -> EvaluationAnswer | None:
    stmt = select(EvaluationAnswer).where(
        EvaluationAnswer.school_id == school_id,
        EvaluationAnswer.attempt_id == attempt_id,
        EvaluationAnswer.question_id == question_id,
    )
    return db.execute(stmt).scalar_one_or_none()


def list_answers_for_attempt(
    db: Session, school_id: uuid.UUID, attempt_id: uuid.UUID
) -> list[EvaluationAnswer]:
    stmt = select(EvaluationAnswer).where(
        EvaluationAnswer.school_id == school_id, EvaluationAnswer.attempt_id == attempt_id
    )
    return list(db.execute(stmt).scalars().all())


def list_selected_option_ids(
    db: Session, school_id: uuid.UUID, answer_id: uuid.UUID
) -> list[uuid.UUID]:
    stmt = select(EvaluationAnswerOption.option_id).where(
        EvaluationAnswerOption.school_id == school_id, EvaluationAnswerOption.answer_id == answer_id
    )
    return list(db.execute(stmt).scalars().all())


def clear_selected_options(db: Session, answer_id: uuid.UUID) -> None:
    stmt = select(EvaluationAnswerOption).where(EvaluationAnswerOption.answer_id == answer_id)
    for row in db.execute(stmt).scalars().all():
        db.delete(row)
