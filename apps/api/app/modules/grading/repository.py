from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.grading.models import (
    CriterionGrade,
    CriterionGradeRevision,
    Rubric,
    RubricCriterion,
)


def get_rubric(db: Session, school_id: uuid.UUID, rubric_id: uuid.UUID) -> Rubric | None:
    stmt = select(Rubric).where(Rubric.id == rubric_id, Rubric.school_id == school_id)
    return db.execute(stmt).scalar_one_or_none()


def find_rubric(
    db: Session,
    school_id: uuid.UUID,
    subject_grade_level_id: uuid.UUID,
    grading_period_id: uuid.UUID,
    exclude_id: uuid.UUID | None = None,
) -> Rubric | None:
    stmt = select(Rubric).where(
        Rubric.school_id == school_id,
        Rubric.subject_grade_level_id == subject_grade_level_id,
        Rubric.grading_period_id == grading_period_id,
    )
    if exclude_id is not None:
        stmt = stmt.where(Rubric.id != exclude_id)
    return db.execute(stmt).scalar_one_or_none()


def list_rubrics_for_subject_grade_level(
    db: Session, school_id: uuid.UUID, subject_grade_level_id: uuid.UUID
) -> list[Rubric]:
    stmt = select(Rubric).where(
        Rubric.school_id == school_id, Rubric.subject_grade_level_id == subject_grade_level_id
    )
    return list(db.execute(stmt).scalars().all())


def get_criterion(
    db: Session, school_id: uuid.UUID, criterion_id: uuid.UUID
) -> RubricCriterion | None:
    stmt = select(RubricCriterion).where(
        RubricCriterion.id == criterion_id, RubricCriterion.school_id == school_id
    )
    return db.execute(stmt).scalar_one_or_none()


def list_criteria_for_rubric(
    db: Session, school_id: uuid.UUID, rubric_id: uuid.UUID
) -> list[RubricCriterion]:
    stmt = (
        select(RubricCriterion)
        .where(RubricCriterion.school_id == school_id, RubricCriterion.rubric_id == rubric_id)
        .order_by(RubricCriterion.sort_order)
    )
    return list(db.execute(stmt).scalars().all())


def has_any_grade_for_rubric(db: Session, school_id: uuid.UUID, rubric_id: uuid.UUID) -> bool:
    stmt = (
        select(CriterionGrade.id)
        .join(RubricCriterion, RubricCriterion.id == CriterionGrade.rubric_criterion_id)
        .where(CriterionGrade.school_id == school_id, RubricCriterion.rubric_id == rubric_id)
        .limit(1)
    )
    return db.execute(stmt).scalar_one_or_none() is not None


def get_criterion_grade(
    db: Session, course_id: uuid.UUID, student_id: uuid.UUID, rubric_criterion_id: uuid.UUID
) -> CriterionGrade | None:
    stmt = select(CriterionGrade).where(
        CriterionGrade.course_id == course_id,
        CriterionGrade.student_id == student_id,
        CriterionGrade.rubric_criterion_id == rubric_criterion_id,
    )
    return db.execute(stmt).scalar_one_or_none()


def list_criterion_grades_for_course_period(
    db: Session, school_id: uuid.UUID, course_id: uuid.UUID, grading_period_id: uuid.UUID
) -> list[CriterionGrade]:
    """Todas las notas por criterio de un curso para un período puntual —
    atraviesa `RubricCriterion -> Rubric` para filtrar por período, ya que
    `CriterionGrade` no lo guarda directo (lo hereda del criterio)."""
    stmt = (
        select(CriterionGrade)
        .join(RubricCriterion, RubricCriterion.id == CriterionGrade.rubric_criterion_id)
        .join(Rubric, Rubric.id == RubricCriterion.rubric_id)
        .where(
            CriterionGrade.school_id == school_id,
            CriterionGrade.course_id == course_id,
            Rubric.grading_period_id == grading_period_id,
        )
    )
    return list(db.execute(stmt).scalars().all())


def list_criterion_grades_for_student_course(
    db: Session, school_id: uuid.UUID, course_id: uuid.UUID, student_id: uuid.UUID
) -> list[CriterionGrade]:
    stmt = select(CriterionGrade).where(
        CriterionGrade.school_id == school_id,
        CriterionGrade.course_id == course_id,
        CriterionGrade.student_id == student_id,
    )
    return list(db.execute(stmt).scalars().all())


def next_revision_number(db: Session, criterion_grade_id: uuid.UUID) -> int:
    stmt = select(CriterionGradeRevision.revision_number).where(
        CriterionGradeRevision.criterion_grade_id == criterion_grade_id
    ).order_by(CriterionGradeRevision.revision_number.desc())
    last = db.execute(stmt).scalars().first()
    return (last or 0) + 1
