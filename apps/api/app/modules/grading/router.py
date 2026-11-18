from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, get_current_user, require_permission
from app.core.permissions import ACADEMICS_MANAGE, COURSE_READ, GRADE_PUBLISH, GRADE_RECORD
from app.db.session import get_db
from app.modules.grading import repository as grading_repo
from app.modules.grading import service as grading_service
from app.modules.grading.models import CriterionGrade, Rubric, RubricCriterion
from app.modules.grading.schemas import (
    CriterionGradeOut,
    CriterionGradeUpsert,
    RubricCreate,
    RubricCriterionCreate,
    RubricCriterionOut,
    RubricCriterionUpdate,
    RubricOut,
)
from app.modules.identity.models import User

router = APIRouter(tags=["grading"])


@router.post("/rubrics", response_model=RubricOut)
def create_rubric(
    payload: RubricCreate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> Rubric:
    return grading_service.create_rubric(
        db, current, payload.subject_grade_level_id, payload.grading_period_id
    )


@router.get(
    "/subject-grade-levels/{subject_grade_level_id}/rubrics", response_model=list[RubricOut]
)
def list_rubrics_for_subject_grade_level(
    subject_grade_level_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[Rubric]:
    return grading_repo.list_rubrics_for_subject_grade_level(
        db, current.school_id, subject_grade_level_id
    )


@router.post("/rubrics/{rubric_id}/archive", response_model=RubricOut)
def archive_rubric(
    rubric_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> Rubric:
    return grading_service.set_rubric_status(db, current, rubric_id, "archived")


@router.delete("/rubrics/{rubric_id}", status_code=204, response_model=None)
def delete_rubric(
    rubric_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> None:
    grading_service.delete_rubric(db, current, rubric_id, request.state.request_id)


@router.post("/rubrics/{rubric_id}/activate", response_model=RubricOut)
def activate_rubric(
    rubric_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> Rubric:
    return grading_service.set_rubric_status(db, current, rubric_id, "active")


@router.post("/rubrics/{rubric_id}/criteria", response_model=RubricCriterionOut)
def add_criterion(
    rubric_id: uuid.UUID,
    payload: RubricCriterionCreate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> RubricCriterion:
    return grading_service.add_criterion(
        db, current, rubric_id, payload.name, payload.max_points, payload.sort_order
    )


@router.get("/rubrics/{rubric_id}/criteria", response_model=list[RubricCriterionOut])
def list_criteria(
    rubric_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[RubricCriterion]:
    return grading_repo.list_criteria_for_rubric(db, current.school_id, rubric_id)


@router.patch("/rubrics/criteria/{criterion_id}", response_model=RubricCriterionOut)
def update_criterion(
    criterion_id: uuid.UUID,
    payload: RubricCriterionUpdate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> RubricCriterion:
    return grading_service.update_criterion(db, current, criterion_id, payload)


@router.post("/rubrics/criteria/{criterion_id}/archive", response_model=RubricCriterionOut)
def archive_criterion(
    criterion_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> RubricCriterion:
    return grading_service.set_criterion_status(db, current, criterion_id, "archived")


@router.post("/rubrics/criteria/{criterion_id}/activate", response_model=RubricCriterionOut)
def activate_criterion(
    criterion_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> RubricCriterion:
    return grading_service.set_criterion_status(db, current, criterion_id, "active")


@router.get(
    "/courses/{course_id}/grading-periods/{grading_period_id}/rubric",
    response_model=RubricOut | None,
)
def get_course_period_rubric(
    course_id: uuid.UUID,
    grading_period_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> Rubric | None:
    return grading_service.get_course_period_rubric(
        db, current, user.id, course_id, grading_period_id
    )


@router.get(
    "/courses/{course_id}/grading-periods/{grading_period_id}/grades",
    response_model=list[CriterionGradeOut],
)
def list_course_period_grades(
    course_id: uuid.UUID,
    grading_period_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[CriterionGrade]:
    return grading_service.list_course_period_grades(
        db, current, user.id, course_id, grading_period_id
    )


@router.put(
    "/courses/{course_id}/students/{student_id}/criterion-grades/{criterion_id}",
    response_model=CriterionGradeOut,
)
def record_criterion_grade(
    course_id: uuid.UUID,
    student_id: uuid.UUID,
    criterion_id: uuid.UUID,
    payload: CriterionGradeUpsert,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(GRADE_RECORD)),
) -> CriterionGrade:
    return grading_service.record_criterion_grade(
        db, current, user.id, course_id, student_id, criterion_id, payload.score,
        request.state.request_id,
    )


@router.post(
    "/courses/{course_id}/grading-periods/{grading_period_id}/publish",
    response_model=list[CriterionGradeOut],
)
def publish_course_period_grades(
    course_id: uuid.UUID,
    grading_period_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(GRADE_PUBLISH)),
) -> list[CriterionGrade]:
    return grading_service.publish_course_period_grades(
        db, current, user.id, course_id, grading_period_id, request.state.request_id
    )
