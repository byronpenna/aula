"""Reglas de negocio de rúbricas y notas (sección nueva, "manejar notas").

Una rúbrica (`Rubric`) cuelga de una materia-grado (`SubjectGradeLevel`, ver
`app/modules/academics/models.py`) y un período puntual del año, nunca de un
curso: así todos los cursos que dictan la misma materia en el mismo grado
—distintas secciones, distintos docentes— comparten automáticamente sus
criterios y pesos. Grabar una nota (`CriterionGrade`) sigue el mismo criterio de
acceso que administrar el curso (`academics_service.require_course_staff_access`):
admin/coordinación, o el docente encargado de ese curso puntual.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.errors import ConflictError, NotFoundError, UnprocessableError
from app.modules.academics import repository as academics_repo
from app.modules.academics import service as academics_service
from app.modules.academics.models import Course
from app.modules.grading import repository as grading_repo
from app.modules.grading.models import (
    CriterionGrade,
    CriterionGradeRevision,
    Rubric,
    RubricCriterion,
)
from app.modules.grading.schemas import RubricCriterionUpdate
from app.modules.identity import repository as identity_repo
from app.modules.identity import service as identity_service


def _require_subject_grade_level(
    db: Session, school_id: uuid.UUID, subject_grade_level_id: uuid.UUID
):
    subject_grade_level = academics_repo.get_subject_grade_level(
        db, school_id, subject_grade_level_id
    )
    if subject_grade_level is None:
        raise NotFoundError("La materia-grado indicada no existe en este colegio.")
    return subject_grade_level


def _require_grading_period(db: Session, school_id: uuid.UUID, grading_period_id: uuid.UUID):
    period = academics_repo.get_grading_period(db, school_id, grading_period_id)
    if period is None:
        raise NotFoundError("El período indicado no existe en este colegio.")
    return period


def _require_course(db: Session, school_id: uuid.UUID, course_id: uuid.UUID) -> Course:
    course = academics_repo.get_course(db, school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    return course


def _own_or_linked_student_ids(
    db: Session, current: CurrentMembership, user_id: uuid.UUID
) -> set[uuid.UUID]:
    """Mismo cómputo que `academics_service.list_visible_courses` para alumno/
    tutor: el propio alumno, o los alumnos con vínculo activo de tutoría."""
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


def create_rubric(
    db: Session,
    current: CurrentMembership,
    subject_grade_level_id: uuid.UUID,
    grading_period_id: uuid.UUID,
) -> Rubric:
    subject_grade_level = _require_subject_grade_level(
        db, current.school_id, subject_grade_level_id
    )
    period = _require_grading_period(db, current.school_id, grading_period_id)
    if period.academic_year_id != subject_grade_level.academic_year_id:
        raise UnprocessableError(
            "El período indicado corresponde a un año académico distinto al de la materia-grado."
        )
    if grading_repo.find_rubric(db, current.school_id, subject_grade_level_id, grading_period_id):
        raise ConflictError("Ya existe una rúbrica para esa materia-grado en ese período.")

    rubric = Rubric(
        school_id=current.school_id,
        subject_grade_level_id=subject_grade_level_id,
        grading_period_id=grading_period_id,
    )
    db.add(rubric)
    db.commit()
    db.refresh(rubric)
    return rubric


def set_rubric_status(
    db: Session, current: CurrentMembership, rubric_id: uuid.UUID, status: str
) -> Rubric:
    rubric = grading_repo.get_rubric(db, current.school_id, rubric_id)
    if rubric is None:
        raise NotFoundError("La rúbrica indicada no existe en este colegio.")
    rubric.status = status
    db.commit()
    db.refresh(rubric)
    return rubric


def delete_rubric(
    db: Session,
    current: CurrentMembership,
    rubric_id: uuid.UUID,
    request_id: str | None,
) -> None:
    """Borrado real, no archivado (a diferencia del resto del catálogo
    académico): solo tiene sentido mientras la rúbrica no tiene ninguna nota
    cargada todavía (ver `has_any_grade_for_rubric`); si ya hay notas, aunque
    sea en borrador, se rechaza y se indica archivar en su lugar — borrar en
    ese punto se llevaría notas reales de alumnos sin dejar rastro, rompiendo
    el mismo principio de historial inmutable que `CriterionGradeRevision`."""
    rubric = grading_repo.get_rubric(db, current.school_id, rubric_id)
    if rubric is None:
        raise NotFoundError("La rúbrica indicada no existe en este colegio.")
    if grading_repo.has_any_grade_for_rubric(db, current.school_id, rubric_id):
        raise UnprocessableError(
            "No se puede eliminar: ya hay notas registradas contra esta rúbrica. "
            "Archívala en vez de eliminarla."
        )

    for criterion in grading_repo.list_criteria_for_rubric(db, current.school_id, rubric_id):
        db.delete(criterion)
    db.flush()  # fuerza los DELETE de los criterios antes del de la rúbrica (FK)
    db.delete(rubric)
    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=current.membership.user_id,
        action="rubric.delete",
        target_type="rubric",
        target_id=str(rubric_id),
        request_id=request_id,
    )
    db.commit()


# Tope nacional de la escala de notas (sección "Riesgos conocidos" de
# docs/IMPLEMENTATION_STATUS.md: la escala total es la suma de los max_points
# de los criterios activos). El Salvador califica sobre 100, así que esa suma
# nunca puede superarlo — se valida acá, no solo en el formulario del
# frontend, para que tampoco se pueda romper por API directa.
MAX_RUBRIC_TOTAL_POINTS = Decimal("100")


def _active_criteria_total(
    db: Session,
    school_id: uuid.UUID,
    rubric_id: uuid.UUID,
    *,
    exclude_criterion_id: uuid.UUID | None = None,
) -> Decimal:
    criteria = grading_repo.list_criteria_for_rubric(db, school_id, rubric_id)
    total = Decimal("0")
    for criterion in criteria:
        if criterion.status != "active":
            continue
        if exclude_criterion_id is not None and criterion.id == exclude_criterion_id:
            continue
        total += criterion.max_points
    return total


def _require_rubric_total_within_limit(
    existing_total: Decimal, incoming_points: Decimal
) -> None:
    if existing_total + incoming_points > MAX_RUBRIC_TOTAL_POINTS:
        raise UnprocessableError(
            f"La suma de los criterios activos de esta rúbrica no puede superar "
            f"{MAX_RUBRIC_TOTAL_POINTS} puntos (ya tiene {existing_total} de otros "
            "criterios activos)."
        )


def add_criterion(
    db: Session,
    current: CurrentMembership,
    rubric_id: uuid.UUID,
    name: str,
    max_points: Decimal,
    sort_order: int,
) -> RubricCriterion:
    rubric = grading_repo.get_rubric(db, current.school_id, rubric_id)
    if rubric is None:
        raise NotFoundError("La rúbrica indicada no existe en este colegio.")
    if max_points <= 0:
        raise UnprocessableError("max_points debe ser mayor que cero.")
    existing_total = _active_criteria_total(db, current.school_id, rubric_id)
    _require_rubric_total_within_limit(existing_total, max_points)

    criterion = RubricCriterion(
        school_id=current.school_id,
        rubric_id=rubric_id,
        name=name,
        max_points=max_points,
        sort_order=sort_order,
    )
    db.add(criterion)
    db.commit()
    db.refresh(criterion)
    return criterion


def update_criterion(
    db: Session,
    current: CurrentMembership,
    criterion_id: uuid.UUID,
    payload: RubricCriterionUpdate,
) -> RubricCriterion:
    criterion = grading_repo.get_criterion(db, current.school_id, criterion_id)
    if criterion is None:
        raise NotFoundError("El criterio indicado no existe en este colegio.")
    if payload.max_points is not None:
        if payload.max_points <= 0:
            raise UnprocessableError("max_points debe ser mayor que cero.")
        if criterion.status == "active":
            existing_total = _active_criteria_total(
                db, current.school_id, criterion.rubric_id, exclude_criterion_id=criterion.id
            )
            _require_rubric_total_within_limit(existing_total, payload.max_points)

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(criterion, field, value)
    db.commit()
    db.refresh(criterion)
    return criterion


def set_criterion_status(
    db: Session, current: CurrentMembership, criterion_id: uuid.UUID, status: str
) -> RubricCriterion:
    criterion = grading_repo.get_criterion(db, current.school_id, criterion_id)
    if criterion is None:
        raise NotFoundError("El criterio indicado no existe en este colegio.")
    if status == "active" and criterion.status != "active":
        existing_total = _active_criteria_total(
            db, current.school_id, criterion.rubric_id, exclude_criterion_id=criterion.id
        )
        _require_rubric_total_within_limit(existing_total, criterion.max_points)
    criterion.status = status
    db.commit()
    db.refresh(criterion)
    return criterion


def get_course_period_rubric(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
    grading_period_id: uuid.UUID,
) -> Rubric | None:
    """Resuelve la rúbrica vigente de un curso para un período (sección nueva):
    la rúbrica no cuelga del curso sino de su materia-grado, así que varios
    cursos (distintas secciones/docentes) de la misma materia-grado resuelven
    siempre a la misma fila."""
    course = _require_course(db, current.school_id, course_id)
    academics_service.require_course_access(db, current, user_id, course)
    _require_grading_period(db, current.school_id, grading_period_id)
    return grading_repo.find_rubric(
        db, current.school_id, course.subject_grade_level_id, grading_period_id
    )


def record_criterion_grade(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
    student_id: uuid.UUID,
    rubric_criterion_id: uuid.UUID,
    score: Decimal,
    request_id: str | None,
) -> CriterionGrade:
    course = _require_course(db, current.school_id, course_id)
    academics_service.require_course_staff_access(db, current, user_id, course)

    criterion = grading_repo.get_criterion(db, current.school_id, rubric_criterion_id)
    if criterion is None:
        raise NotFoundError("El criterio indicado no existe en este colegio.")
    rubric = grading_repo.get_rubric(db, current.school_id, criterion.rubric_id)
    if rubric is None or rubric.subject_grade_level_id != course.subject_grade_level_id:
        raise UnprocessableError(
            "Este criterio no pertenece a la rúbrica de la materia-grado de este curso."
        )
    if not academics_repo.is_student_enrolled_in_course(db, course_id, student_id):
        raise UnprocessableError("El alumno indicado no está matriculado en este curso.")
    if score < 0 or score > criterion.max_points:
        raise UnprocessableError(f"La nota debe estar entre 0 y {criterion.max_points}.")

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
        existing.score = score
        existing.recorded_by_user_id = user_id
        criterion_grade = existing
    else:
        criterion_grade = CriterionGrade(
            school_id=current.school_id,
            course_id=course_id,
            student_id=student_id,
            rubric_criterion_id=rubric_criterion_id,
            score=score,
            recorded_by_user_id=user_id,
        )
        db.add(criterion_grade)

    db.flush()
    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action="criterion_grade.record",
        target_type="criterion_grade",
        target_id=str(criterion_grade.id),
        request_id=request_id,
    )
    db.commit()
    db.refresh(criterion_grade)
    return criterion_grade


def list_course_period_grades(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
    grading_period_id: uuid.UUID,
) -> list[CriterionGrade]:
    """Quien administra el curso ve todo (borrador incluido); alumno/tutor solo
    ven, de su propio alumno, las notas ya publicadas (mismo criterio que
    `Submission`/`Assignment.status == "published"`)."""
    course = _require_course(db, current.school_id, course_id)
    academics_service.require_course_access(db, current, user_id, course)
    _require_grading_period(db, current.school_id, grading_period_id)

    rows = grading_repo.list_criterion_grades_for_course_period(
        db, current.school_id, course_id, grading_period_id
    )

    is_staff = {"school_admin", "coordinator"} & current.role_codes or (
        "teacher" in current.role_codes
        and academics_repo.is_teacher_of_course(db, course_id, user_id)
    )
    if is_staff:
        return rows

    own_student_ids = _own_or_linked_student_ids(db, current, user_id)
    return [
        row for row in rows if row.status == "published" and row.student_id in own_student_ids
    ]


def publish_course_period_grades(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
    grading_period_id: uuid.UUID,
    request_id: str | None,
) -> list[CriterionGrade]:
    course = _require_course(db, current.school_id, course_id)
    academics_service.require_course_staff_access(db, current, user_id, course)
    _require_grading_period(db, current.school_id, grading_period_id)

    rows = grading_repo.list_criterion_grades_for_course_period(
        db, current.school_id, course_id, grading_period_id
    )
    changed = [row for row in rows if row.status != "published"]
    for row in changed:
        row.status = "published"
    if changed:
        identity_service.record_audit_event(
            db,
            school_id=current.school_id,
            actor_id=user_id,
            action="criterion_grade.publish",
            target_type="course",
            target_id=f"{course_id}:{grading_period_id}",
            request_id=request_id,
        )
        db.commit()
        for row in rows:
            db.refresh(row)
    return rows
