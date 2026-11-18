from __future__ import annotations

import uuid
from decimal import Decimal

from pydantic import BaseModel, ConfigDict


class RubricCreate(BaseModel):
    subject_grade_level_id: uuid.UUID
    grading_period_id: uuid.UUID


class RubricOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    subject_grade_level_id: uuid.UUID
    grading_period_id: uuid.UUID
    status: str


class RubricCriterionCreate(BaseModel):
    name: str
    max_points: Decimal
    sort_order: int = 0


class RubricCriterionUpdate(BaseModel):
    name: str | None = None
    max_points: Decimal | None = None
    sort_order: int | None = None


class RubricCriterionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    rubric_id: uuid.UUID
    name: str
    max_points: Decimal
    sort_order: int
    status: str


class CriterionGradeUpsert(BaseModel):
    score: Decimal


class CriterionGradeOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    course_id: uuid.UUID
    student_id: uuid.UUID
    rubric_criterion_id: uuid.UUID
    score: Decimal
    status: str
    recorded_by_user_id: uuid.UUID
