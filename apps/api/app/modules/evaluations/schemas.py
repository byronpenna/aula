from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict


class EvaluationCreate(BaseModel):
    title: str
    description: str | None = None
    event_date: date | None = None
    is_graded: bool = True
    grading_period_id: uuid.UUID | None = None
    rubric_criterion_id: uuid.UUID | None = None


class EvaluationUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    event_date: date | None = None
    is_graded: bool | None = None
    grading_period_id: uuid.UUID | None = None
    rubric_criterion_id: uuid.UUID | None = None


class EvaluationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    course_id: uuid.UUID
    title: str
    description: str | None
    event_date: date | None
    is_graded: bool
    status: str
    grading_period_id: uuid.UUID | None
    rubric_criterion_id: uuid.UUID | None
    created_by_user_id: uuid.UUID


class EvaluationGradeUpsert(BaseModel):
    score: Decimal


class EvaluationGradeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    evaluation_id: uuid.UUID
    course_id: uuid.UUID
    student_id: uuid.UUID
    score: Decimal
    status: str
    recorded_by_user_id: uuid.UUID


QuestionKind = Literal["single_choice", "multiple_choice", "true_false", "short_answer"]


class EvaluationQuestionOptionCreate(BaseModel):
    label: str
    is_correct: bool = False


class EvaluationQuestionOptionUpdate(BaseModel):
    label: str | None = None
    is_correct: bool | None = None
    sort_order: int | None = None


class EvaluationQuestionOptionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    question_id: uuid.UUID
    label: str
    is_correct: bool
    sort_order: int


class EvaluationQuestionCreate(BaseModel):
    kind: QuestionKind
    prompt: str
    points: Decimal = Decimal("1")
    # single_choice / multiple_choice: 2+ opciones, al menos una `is_correct`.
    options: list[EvaluationQuestionOptionCreate] = []
    # true_false: ignora `options` (son fijas "Verdadero"/"Falso"); indica aquí
    # cuál de las dos es la correcta.
    correct_boolean: bool | None = None


class EvaluationQuestionUpdate(BaseModel):
    prompt: str | None = None
    points: Decimal | None = None
    sort_order: int | None = None
    # single_choice / multiple_choice: reemplaza todas las opciones existentes.
    options: list[EvaluationQuestionOptionCreate] | None = None
    # true_false: cambia cuál opción es la correcta.
    correct_boolean: bool | None = None


class EvaluationQuestionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    evaluation_id: uuid.UUID
    kind: str
    prompt: str
    points: Decimal
    sort_order: int
    status: str
    options: list[EvaluationQuestionOptionOut] = []


class EvaluationAnswerSubmit(BaseModel):
    # Selección: ids de `EvaluationQuestionOption` marcadas (vacío = ninguna).
    # Texto libre: `answer_text` (las otras preguntas la ignoran).
    option_ids: list[uuid.UUID] = []
    answer_text: str | None = None


class EvaluationAnswerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    attempt_id: uuid.UUID
    question_id: uuid.UUID
    answer_text: str | None
    points_awarded: Decimal | None
    option_ids: list[uuid.UUID] = []


class EvaluationAttemptOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    evaluation_id: uuid.UUID
    student_id: uuid.UUID
    status: str
    submitted_at: datetime | None
    graded_at: datetime | None
    score: Decimal | None


class EvaluationAttemptDetailOut(BaseModel):
    attempt: EvaluationAttemptOut
    answers: list[EvaluationAnswerOut]


class EvaluationGradeShortAnswer(BaseModel):
    # Nota de 0 a 10 (misma convención que el resto del colegio); el servicio
    # la convierte a los puntos que vale la pregunta dentro del examen.
    score: Decimal
