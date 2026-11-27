"""Reglas de negocio de estructura académica y matrícula.

Regla universal (sección 6): toda referencia a una entidad padre se valida contra el
`school_id` efectivo de la membresía actual, no solo se filtra por PK. Esto compensa,
a nivel de aplicación, no tener todavía FKs compuestas `(school_id, parent_id)` en
cada tabla (ver nota en `db/base.py::SchoolScopedMixin` y `docs/IMPLEMENTATION_STATUS.md`).
"""

from __future__ import annotations

import uuid
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.errors import ConflictError, ForbiddenError, NotFoundError, UnprocessableError
from app.modules.academics import repository as academics_repo
from app.modules.academics.models import (
    AcademicYear,
    Course,
    CourseEnrollment,
    CourseScheduleSlot,
    CourseTeacher,
    Enrollment,
    GradeLevel,
    GradingPeriod,
    Section,
    Subject,
    SubjectGradeLevel,
)
from app.modules.academics.schemas import (
    AcademicYearCreate,
    AcademicYearUpdate,
    CourseScheduleSlotIn,
    CourseUpdate,
    EnrollmentCreate,
    GradeLevelUpdate,
    GradingPeriodUpdate,
    SectionUpdate,
    SubjectGradeLevelUpdate,
    SubjectUpdate,
)
from app.modules.identity import repository as identity_repo
from app.modules.identity import service as identity_service


def _normalize(value: str) -> str:
    return " ".join(value.strip().lower().split())


def _record_audit(
    db: Session,
    current: CurrentMembership,
    *,
    action: str,
    target_type: str,
    target_id: str,
    request_id: str | None,
    changes: dict | None = None,
) -> None:
    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=current.membership.user_id,
        action=action,
        target_type=target_type,
        target_id=target_id,
        changes=changes,
        request_id=request_id,
    )


def create_academic_year(
    db: Session, current: CurrentMembership, payload: AcademicYearCreate, request_id: str | None
) -> AcademicYear:
    if payload.ends_on <= payload.starts_on:
        raise UnprocessableError("ends_on debe ser posterior a starts_on.")
    if academics_repo.find_academic_year_by_normalized_label(
        db, current.school_id, _normalize(payload.label)
    ):
        raise ConflictError(f"Ya existe un año académico con la etiqueta '{payload.label}'.")
    year = AcademicYear(
        school_id=current.school_id,
        label=payload.label,
        starts_on=payload.starts_on,
        ends_on=payload.ends_on,
    )
    db.add(year)
    db.flush()
    _record_audit(
        db, current, action="academic_year.create", target_type="academic_year",
        target_id=str(year.id), request_id=request_id,
    )
    db.commit()
    db.refresh(year)
    return year


def update_academic_year(
    db: Session,
    current: CurrentMembership,
    year_id: uuid.UUID,
    payload: AcademicYearUpdate,
    request_id: str | None,
) -> AcademicYear:
    year = academics_repo.get_academic_year(db, current.school_id, year_id)
    if year is None:
        raise NotFoundError("El año académico indicado no existe en este colegio.")
    if payload.label is not None and academics_repo.find_academic_year_by_normalized_label(
        db, current.school_id, _normalize(payload.label), exclude_id=year_id
    ):
        raise ConflictError(f"Ya existe un año académico con la etiqueta '{payload.label}'.")
    starts_on = payload.starts_on if payload.starts_on is not None else year.starts_on
    ends_on = payload.ends_on if payload.ends_on is not None else year.ends_on
    if ends_on <= starts_on:
        raise UnprocessableError("ends_on debe ser posterior a starts_on.")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(year, field, value)
    _record_audit(
        db, current, action="academic_year.update", target_type="academic_year",
        target_id=str(year.id), request_id=request_id,
    )
    db.commit()
    db.refresh(year)
    return year


def set_academic_year_status(
    db: Session,
    current: CurrentMembership,
    year_id: uuid.UUID,
    status: str,
    request_id: str | None,
) -> AcademicYear:
    year = academics_repo.get_academic_year(db, current.school_id, year_id, lock=True)
    if year is None:
        raise NotFoundError("El año académico indicado no existe en este colegio.")
    if year.status != status:
        year.status = status
        _record_audit(
            db, current, action=f"academic_year.{status}", target_type="academic_year",
            target_id=str(year.id), request_id=request_id,
        )
        db.commit()
        db.refresh(year)
    return year


def _validate_grading_period_dates(year: AcademicYear, starts_on: date, ends_on: date) -> None:
    if ends_on <= starts_on:
        raise UnprocessableError("La fecha de fin debe ser posterior a la de inicio.")
    if starts_on < year.starts_on or ends_on > year.ends_on:
        raise UnprocessableError("Las fechas del período deben estar dentro del año académico.")


def create_grading_period(
    db: Session, current: CurrentMembership, academic_year_id: uuid.UUID, name: str,
    starts_on: date, ends_on: date,
) -> GradingPeriod:
    year = academics_repo.get_academic_year(db, current.school_id, academic_year_id, lock=True)
    if year is None:
        raise NotFoundError("El año académico indicado no existe en este colegio.")
    clean_name = " ".join(name.split())
    if not clean_name:
        raise UnprocessableError("Escribe el nombre del período.")
    _validate_grading_period_dates(year, starts_on, ends_on)
    if academics_repo.find_grading_period_by_normalized_name(
        db, current.school_id, academic_year_id, _normalize(clean_name)
    ):
        raise ConflictError(f"Ya existe un período llamado '{clean_name}' en ese año académico.")
    period = GradingPeriod(
        school_id=current.school_id,
        academic_year_id=academic_year_id,
        name=clean_name,
        starts_on=starts_on,
        ends_on=ends_on,
    )
    db.add(period)
    db.commit()
    db.refresh(period)
    return period


def update_grading_period(
    db: Session,
    current: CurrentMembership,
    grading_period_id: uuid.UUID,
    payload: GradingPeriodUpdate,
) -> GradingPeriod:
    period = academics_repo.get_grading_period(db, current.school_id, grading_period_id)
    if period is None:
        raise NotFoundError("El período indicado no existe en este colegio.")
    year = academics_repo.get_academic_year(db, current.school_id, period.academic_year_id, lock=True)
    if year is None:
        raise NotFoundError("El año académico indicado no existe en este colegio.")
    db.refresh(period)
    changes = payload.model_dump(exclude_none=True)
    if payload.name is not None:
        name = " ".join(payload.name.split())
        if not name:
            raise UnprocessableError("Escribe el nombre del período.")
        if academics_repo.find_grading_period_by_normalized_name(
            db, current.school_id, period.academic_year_id, _normalize(name),
            exclude_id=grading_period_id,
        ):
            raise ConflictError(f"Ya existe un período llamado '{name}' en ese año académico.")
        changes["name"] = name

    if payload.starts_on is not None or payload.ends_on is not None:
        _validate_grading_period_dates(
            year, payload.starts_on or period.starts_on, payload.ends_on or period.ends_on,
        )
    for field, value in changes.items():
        setattr(period, field, value)
    db.commit()
    db.refresh(period)
    return period


def set_grading_period_status(
    db: Session, current: CurrentMembership, grading_period_id: uuid.UUID, status: str
) -> GradingPeriod:
    period = academics_repo.get_grading_period(db, current.school_id, grading_period_id)
    if period is None:
        raise NotFoundError("El período indicado no existe en este colegio.")
    period.status = status
    db.commit()
    db.refresh(period)
    return period


def _require_grade_level(
    db: Session, school_id: uuid.UUID, grade_level_id: uuid.UUID
) -> GradeLevel:
    grade_level = academics_repo.get_grade_level(db, school_id, grade_level_id)
    if grade_level is None:
        raise NotFoundError("El grado indicado no existe en este colegio.")
    return grade_level


def _require_academic_year(db: Session, school_id: uuid.UUID, year_id: uuid.UUID) -> AcademicYear:
    year = academics_repo.get_academic_year(db, school_id, year_id)
    if year is None:
        raise NotFoundError("El año académico indicado no existe en este colegio.")
    return year


def create_grade_level(
    db: Session, current: CurrentMembership, name: str, sort_order: int
) -> GradeLevel:
    if academics_repo.find_grade_level_by_normalized_name(
        db, current.school_id, _normalize(name)
    ):
        raise ConflictError(f"Ya existe un grado llamado '{name}'.")
    if sort_order < 1:
        raise UnprocessableError("sort_order debe ser un entero positivo.")
    grade_level = GradeLevel(school_id=current.school_id, name=name, sort_order=sort_order)
    db.add(grade_level)
    db.commit()
    db.refresh(grade_level)
    return grade_level


def update_grade_level(
    db: Session, current: CurrentMembership, grade_level_id: uuid.UUID, payload: GradeLevelUpdate
) -> GradeLevel:
    grade_level = academics_repo.get_grade_level(db, current.school_id, grade_level_id)
    if grade_level is None:
        raise NotFoundError("El grado indicado no existe en este colegio.")
    if payload.name is not None and academics_repo.find_grade_level_by_normalized_name(
        db, current.school_id, _normalize(payload.name), exclude_id=grade_level_id
    ):
        raise ConflictError(f"Ya existe un grado llamado '{payload.name}'.")
    if payload.sort_order is not None and payload.sort_order < 1:
        raise UnprocessableError("sort_order debe ser un entero positivo.")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(grade_level, field, value)
    db.commit()
    db.refresh(grade_level)
    return grade_level


def set_grade_level_status(
    db: Session, current: CurrentMembership, grade_level_id: uuid.UUID, status: str
) -> GradeLevel:
    grade_level = academics_repo.get_grade_level(db, current.school_id, grade_level_id)
    if grade_level is None:
        raise NotFoundError("El grado indicado no existe en este colegio.")
    grade_level.status = status
    db.commit()
    db.refresh(grade_level)
    return grade_level


def create_subject(db: Session, current: CurrentMembership, code: str, name: str) -> Subject:
    if academics_repo.find_subject_by_normalized_code(db, current.school_id, _normalize(code)):
        raise ConflictError(f"Ya existe una materia con el código '{code}'.")
    subject = Subject(school_id=current.school_id, code=code, name=name)
    db.add(subject)
    db.commit()
    db.refresh(subject)
    return subject


def update_subject(
    db: Session, current: CurrentMembership, subject_id: uuid.UUID, payload: SubjectUpdate
) -> Subject:
    subject = academics_repo.get_subject(db, current.school_id, subject_id)
    if subject is None:
        raise NotFoundError("La materia indicada no existe en este colegio.")
    if payload.code is not None and academics_repo.find_subject_by_normalized_code(
        db, current.school_id, _normalize(payload.code), exclude_id=subject_id
    ):
        raise ConflictError(f"Ya existe una materia con el código '{payload.code}'.")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(subject, field, value)
    db.commit()
    db.refresh(subject)
    return subject


def set_subject_status(
    db: Session, current: CurrentMembership, subject_id: uuid.UUID, status: str
) -> Subject:
    subject = academics_repo.get_subject(db, current.school_id, subject_id)
    if subject is None:
        raise NotFoundError("La materia indicada no existe en este colegio.")
    subject.status = status
    db.commit()
    db.refresh(subject)
    return subject


def create_subject_grade_level(
    db: Session,
    current: CurrentMembership,
    academic_year_id: uuid.UUID,
    subject_id: uuid.UUID,
    grade_level_id: uuid.UUID,
) -> SubjectGradeLevel:
    _require_academic_year(db, current.school_id, academic_year_id)
    subject = academics_repo.get_subject(db, current.school_id, subject_id)
    if subject is None:
        raise NotFoundError("La materia indicada no existe en este colegio.")
    _require_grade_level(db, current.school_id, grade_level_id)
    if academics_repo.find_subject_grade_level(
        db, current.school_id, academic_year_id, subject_id, grade_level_id
    ):
        raise ConflictError(
            "Ya existe un vínculo materia-grado para esa combinación de año, materia y grado."
        )
    subject_grade_level = SubjectGradeLevel(
        school_id=current.school_id,
        academic_year_id=academic_year_id,
        subject_id=subject_id,
        grade_level_id=grade_level_id,
    )
    db.add(subject_grade_level)
    db.commit()
    db.refresh(subject_grade_level)
    return subject_grade_level


def update_subject_grade_level(
    db: Session,
    current: CurrentMembership,
    subject_grade_level_id: uuid.UUID,
    payload: SubjectGradeLevelUpdate,
) -> SubjectGradeLevel:
    subject_grade_level = academics_repo.get_subject_grade_level(
        db, current.school_id, subject_grade_level_id
    )
    if subject_grade_level is None:
        raise NotFoundError("El vínculo materia-grado indicado no existe en este colegio.")

    if payload.academic_year_id is not None:
        _require_academic_year(db, current.school_id, payload.academic_year_id)
    if payload.subject_id is not None:
        subject = academics_repo.get_subject(db, current.school_id, payload.subject_id)
        if subject is None:
            raise NotFoundError("La materia indicada no existe en este colegio.")
    if payload.grade_level_id is not None:
        _require_grade_level(db, current.school_id, payload.grade_level_id)

    year_id = payload.academic_year_id or subject_grade_level.academic_year_id
    subject_id = payload.subject_id or subject_grade_level.subject_id
    grade_id = payload.grade_level_id or subject_grade_level.grade_level_id
    if academics_repo.find_subject_grade_level(
        db, current.school_id, year_id, subject_id, grade_id, exclude_id=subject_grade_level_id
    ):
        raise ConflictError(
            "Ya existe un vínculo materia-grado para esa combinación de año, materia y grado."
        )

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(subject_grade_level, field, value)
    db.commit()
    db.refresh(subject_grade_level)
    return subject_grade_level


def set_subject_grade_level_status(
    db: Session, current: CurrentMembership, subject_grade_level_id: uuid.UUID, status: str
) -> SubjectGradeLevel:
    subject_grade_level = academics_repo.get_subject_grade_level(
        db, current.school_id, subject_grade_level_id
    )
    if subject_grade_level is None:
        raise NotFoundError("El vínculo materia-grado indicado no existe en este colegio.")
    subject_grade_level.status = status
    db.commit()
    db.refresh(subject_grade_level)
    return subject_grade_level


def create_section(
    db: Session, current: CurrentMembership, academic_year_id: uuid.UUID,
    grade_level_id: uuid.UUID, name: str,
) -> Section:
    _require_academic_year(db, current.school_id, academic_year_id)
    _require_grade_level(db, current.school_id, grade_level_id)
    if academics_repo.find_section_by_normalized_name(
        db, current.school_id, academic_year_id, grade_level_id, _normalize(name)
    ):
        raise ConflictError(f"Ya existe una sección llamada '{name}' para ese año y grado.")
    section = Section(
        school_id=current.school_id,
        academic_year_id=academic_year_id,
        grade_level_id=grade_level_id,
        name=name,
    )
    db.add(section)
    db.commit()
    db.refresh(section)
    return section


def update_section(
    db: Session, current: CurrentMembership, section_id: uuid.UUID, payload: SectionUpdate
) -> Section:
    section = academics_repo.get_section(db, current.school_id, section_id)
    if section is None:
        raise NotFoundError("La sección indicada no existe en este colegio.")
    if payload.academic_year_id is not None:
        _require_academic_year(db, current.school_id, payload.academic_year_id)
    if payload.grade_level_id is not None:
        _require_grade_level(db, current.school_id, payload.grade_level_id)

    year_id = payload.academic_year_id or section.academic_year_id
    grade_id = payload.grade_level_id or section.grade_level_id
    name = payload.name if payload.name is not None else section.name
    if academics_repo.find_section_by_normalized_name(
        db, current.school_id, year_id, grade_id, _normalize(name), exclude_id=section_id
    ):
        raise ConflictError(f"Ya existe una sección llamada '{name}' para ese año y grado.")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(section, field, value)
    db.commit()
    db.refresh(section)
    return section


def set_section_status(
    db: Session, current: CurrentMembership, section_id: uuid.UUID, status: str
) -> Section:
    section = academics_repo.get_section(db, current.school_id, section_id)
    if section is None:
        raise NotFoundError("La sección indicada no existe en este colegio.")
    section.status = status
    db.commit()
    db.refresh(section)
    return section


def _require_subject_grade_level_for_section(
    db: Session,
    school_id: uuid.UUID,
    subject_grade_level_id: uuid.UUID,
    section: Section,
    academic_year_id: uuid.UUID,
) -> SubjectGradeLevel:
    """Un curso solo puede dictar una materia-grado consistente con su propia
    sección/año (sección 6, notas): así todos los cursos de "Matemática" del
    mismo grado/año —sin importar la sección o el docente— comparten
    automáticamente la misma fila de `SubjectGradeLevel` y, por lo tanto, la
    misma rúbrica de evaluación (ver `app/modules/grading`)."""
    subject_grade_level = academics_repo.get_subject_grade_level(
        db, school_id, subject_grade_level_id
    )
    if subject_grade_level is None:
        raise NotFoundError("La materia-grado indicada no existe en este colegio.")
    if subject_grade_level.grade_level_id != section.grade_level_id:
        raise UnprocessableError(
            "La materia-grado indicada corresponde a un grado distinto al de la sección."
        )
    if subject_grade_level.academic_year_id != academic_year_id:
        raise UnprocessableError(
            "La materia-grado indicada corresponde a un año académico distinto."
        )
    return subject_grade_level


def create_course(
    db: Session, current: CurrentMembership, section_id: uuid.UUID,
    subject_grade_level_id: uuid.UUID, academic_year_id: uuid.UUID, starts_on, ends_on,
    request_id: str | None, modality: str = "virtual",
) -> Course:
    section = academics_repo.get_section(db, current.school_id, section_id)
    if section is None:
        raise NotFoundError("La sección indicada no existe en este colegio.")
    _require_academic_year(db, current.school_id, academic_year_id)
    _require_subject_grade_level_for_section(
        db, current.school_id, subject_grade_level_id, section, academic_year_id
    )
    if ends_on <= starts_on:
        raise UnprocessableError("ends_on debe ser posterior a starts_on.")

    course = Course(
        school_id=current.school_id,
        section_id=section_id,
        subject_grade_level_id=subject_grade_level_id,
        academic_year_id=academic_year_id,
        starts_on=starts_on,
        ends_on=ends_on,
        modality=modality,
    )
    db.add(course)
    db.flush()
    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=current.membership.user_id,
        action="course.create",
        target_type="course",
        target_id=str(course.id),
        request_id=request_id,
    )
    db.commit()
    db.refresh(course)
    return course


def update_course(
    db: Session,
    current: CurrentMembership,
    course_id: uuid.UUID,
    payload: CourseUpdate,
    request_id: str | None,
) -> Course:
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")

    if payload.academic_year_id is not None:
        _require_academic_year(db, current.school_id, payload.academic_year_id)

    if payload.section_id is not None or payload.subject_grade_level_id is not None or (
        payload.academic_year_id is not None
    ):
        section_id = payload.section_id if payload.section_id is not None else course.section_id
        section = academics_repo.get_section(db, current.school_id, section_id)
        if section is None:
            raise NotFoundError("La sección indicada no existe en este colegio.")
        subject_grade_level_id = (
            payload.subject_grade_level_id
            if payload.subject_grade_level_id is not None
            else course.subject_grade_level_id
        )
        year_id = (
            payload.academic_year_id
            if payload.academic_year_id is not None
            else course.academic_year_id
        )
        _require_subject_grade_level_for_section(
            db, current.school_id, subject_grade_level_id, section, year_id
        )

    starts_on = payload.starts_on if payload.starts_on is not None else course.starts_on
    ends_on = payload.ends_on if payload.ends_on is not None else course.ends_on
    if ends_on <= starts_on:
        raise UnprocessableError("ends_on debe ser posterior a starts_on.")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(course, field, value)

    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=current.membership.user_id,
        action="course.update",
        target_type="course",
        target_id=str(course.id),
        request_id=request_id,
    )
    db.commit()
    db.refresh(course)
    return course


def archive_course(
    db: Session, current: CurrentMembership, course_id: uuid.UUID, request_id: str | None
) -> Course:
    """Baja lógica (sección 6): un curso con tareas/entregas/matrículas nunca se
    borra físicamente; se marca `status="archived"`. Desaparece de los listados de
    navegación/matrícula (`academics_repo.list_*`), pero sigue siendo resoluble por
    ID (`academics_repo.get_course`) para no perder el historial de tareas/entregas
    ya existentes."""
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    if course.status != "archived":
        course.status = "archived"
        _record_audit(
            db, current, action="course.archive", target_type="course",
            target_id=str(course.id), request_id=request_id,
        )
        db.commit()
        db.refresh(course)
    return course


def activate_course(
    db: Session, current: CurrentMembership, course_id: uuid.UUID, request_id: str | None
) -> Course:
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    if course.status != "active":
        course.status = "active"
        _record_audit(
            db, current, action="course.activate", target_type="course",
            target_id=str(course.id), request_id=request_id,
        )
        db.commit()
        db.refresh(course)
    return course


def assign_teacher(
    db: Session, current: CurrentMembership, course_id: uuid.UUID, teacher_user_id: uuid.UUID
) -> CourseTeacher:
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    membership = identity_repo.get_active_membership(db, teacher_user_id, current.school_id)
    if membership is None:
        raise UnprocessableError("El docente no tiene una membresía activa en este colegio.")
    if not any(mr.role.code == "teacher" for mr in membership.roles):
        raise UnprocessableError("El usuario indicado no tiene el rol de docente en este colegio.")

    existing = academics_repo.get_course_teacher(db, course_id, teacher_user_id)
    if existing is not None:
        if existing.status != "active":
            existing.status = "active"
            db.commit()
            db.refresh(existing)
        return existing

    course_teacher = CourseTeacher(
        school_id=current.school_id, course_id=course_id, teacher_user_id=teacher_user_id
    )
    db.add(course_teacher)
    db.commit()
    db.refresh(course_teacher)
    return course_teacher


def list_visible_courses(
    db: Session, current: CurrentMembership, user_id: uuid.UUID
) -> list[Course]:
    """Alcance de datos por rol (sección 6): admin/coordinación ven todo el colegio;
    docente solo cursos asignados; alumno/tutor solo cursos donde están matriculados."""
    if {"school_admin", "coordinator"} & current.role_codes:
        return academics_repo.list_all_courses(db, current.school_id)

    if "teacher" in current.role_codes:
        return academics_repo.list_courses_taught_by(db, current.school_id, user_id)

    student_ids: list[uuid.UUID] = []
    if "student" in current.role_codes:
        profile = identity_repo.get_student_profile_by_user(db, current.school_id, user_id)
        if profile:
            student_ids.append(profile.id)
    if "guardian" in current.role_codes:
        for link in identity_repo.get_active_guardian_links_for_user(
            db, current.school_id, user_id
        ):
            student_ids.append(link.student_id)

    return academics_repo.list_courses_for_students(db, current.school_id, student_ids)


def require_open_enrollment_year(
    db: Session, school_id: uuid.UUID, year_id: uuid.UUID, *, lock: bool = False
) -> AcademicYear:
    year = academics_repo.get_academic_year(db, school_id, year_id, lock=lock)
    if year is None:
        raise NotFoundError("El año académico indicado no existe en este colegio.")
    if year.status != "active":
        raise ConflictError("El año académico está cerrado. No admite nuevas matrículas.")
    return year


def create_enrollment(
    db: Session, current: CurrentMembership, payload: EnrollmentCreate, request_id: str | None
) -> Enrollment:
    """La matrícula inicial genera inscripciones de cursos transaccionalmente
    (sección 7): todo se confirma en una sola transacción o nada."""
    require_open_enrollment_year(db, current.school_id, payload.academic_year_id, lock=True)
    section = academics_repo.get_section(db, current.school_id, payload.section_id)
    if section is None:
        raise NotFoundError("La sección indicada no existe en este colegio.")
    if section.academic_year_id != payload.academic_year_id:
        raise UnprocessableError("La sección no pertenece al año académico seleccionado.")
    student = identity_repo.get_student_profile(db, payload.student_id)
    if student is None or student.school_id != current.school_id:
        raise NotFoundError("El alumno indicado no existe en este colegio.")

    # Antes de mutar nada, valida TODOS los cursos solicitados (sección 7: todo se
    # confirma en una transacción o nada) — un curso sin docente encargado asignado
    # no puede recibir matrículas.
    for course_id in payload.course_ids:
        course = academics_repo.get_course(db, current.school_id, course_id)
        if course is None or course.section_id != payload.section_id:
            raise UnprocessableError(
                f"El curso {course_id} no existe en la sección indicada."
            )
        if course.status == "archived":
            raise UnprocessableError(f"El curso {course_id} está archivado; no admite matrículas.")
        if not academics_repo.course_has_active_teacher(db, course_id):
            raise UnprocessableError(
                f"El curso {course_id} no tiene un docente encargado asignado; "
                "asigna uno antes de matricular alumnos."
            )

    enrollment = Enrollment(
        school_id=current.school_id,
        academic_year_id=payload.academic_year_id,
        student_id=payload.student_id,
        section_id=payload.section_id,
        starts_on=payload.starts_on,
    )
    db.add(enrollment)
    db.flush()

    for course_id in payload.course_ids:
        # Idempotente (sección 7, igual que el resto de la matrícula transaccional):
        # matricular otra vez en un curso donde ya está inscrito no debe romper la
        # transacción completa con un IntegrityError de la constraint única.
        if academics_repo.is_student_enrolled_in_course(db, course_id, payload.student_id):
            continue
        db.add(
            CourseEnrollment(
                school_id=current.school_id,
                course_id=course_id,
                student_id=payload.student_id,
                enrollment_id=enrollment.id,
            )
        )

    identity_service.record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=current.membership.user_id,
        action="enrollment.create",
        target_type="enrollment",
        target_id=str(enrollment.id),
        request_id=request_id,
    )
    db.commit()
    db.refresh(enrollment)
    return enrollment


def get_course_schedule(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, course_id: uuid.UUID
) -> list[CourseScheduleSlot]:
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    require_course_access(db, current, user_id, course)
    return academics_repo.list_schedule_slots(db, current.school_id, course_id)


def set_course_schedule(
    db: Session,
    current: CurrentMembership,
    course_id: uuid.UUID,
    slots: list[CourseScheduleSlotIn],
    request_id: str | None,
) -> list[CourseScheduleSlot]:
    """Reemplaza el horario completo del curso (sección nueva: modalidad y
    horario). Sin dependientes (a diferencia de Course/ResourceSection), así que
    se borra todo lo anterior y se insertan las franjas nuevas en la misma
    transacción, nunca un merge franja por franja. Solo admite horario cuando la
    modalidad no es "virtual" — un curso 100% virtual no tiene aula ni horario
    fijo que mostrar en el calendario del alumno."""
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    if course.modality == "virtual" and slots:
        raise UnprocessableError(
            "Un curso virtual no admite horario de clases; cambia la modalidad a "
            "presencial o mixto primero."
        )

    for slot in slots:
        if not 0 <= slot.weekday <= 6:
            raise UnprocessableError("weekday debe estar entre 0 (lunes) y 6 (domingo).")
        if slot.end_time <= slot.start_time:
            raise UnprocessableError("end_time debe ser posterior a start_time.")

    academics_repo.delete_schedule_slots_for_course(db, current.school_id, course_id)
    db.flush()
    created = [
        CourseScheduleSlot(
            school_id=current.school_id,
            course_id=course_id,
            weekday=slot.weekday,
            start_time=slot.start_time,
            end_time=slot.end_time,
            location=(slot.location or "").strip() or None,
        )
        for slot in slots
    ]
    db.add_all(created)
    _record_audit(
        db, current, action="course.schedule.set", target_type="course",
        target_id=str(course_id), request_id=request_id,
    )
    db.commit()
    for row in created:
        db.refresh(row)
    return created


def require_course_access(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, course: Course
) -> None:
    """Verificación de vínculo con el recurso, no solo colegio (sección 6)."""
    if course.school_id != current.school_id:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    if {"school_admin", "coordinator"} & current.role_codes:
        return
    if "teacher" in current.role_codes and academics_repo.is_teacher_of_course(
        db, course.id, user_id
    ):
        return
    if "student" in current.role_codes:
        profile = identity_repo.get_student_profile_by_user(db, current.school_id, user_id)
        if profile and academics_repo.is_student_enrolled_in_course(db, course.id, profile.id):
            return
    if "guardian" in current.role_codes:
        for link in identity_repo.get_active_guardian_links_for_user(
            db, current.school_id, user_id
        ):
            if academics_repo.is_student_enrolled_in_course(db, course.id, link.student_id):
                return
    raise NotFoundError("El curso indicado no existe o no tienes acceso.")


def require_course_staff_access(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, course: Course
) -> None:
    """Ver el alumnado de un curso y editar el nombre de un alumno es una acción de
    quien administra ese curso puntual (sección 6), no de lectura general: admin/
    coordinación en todo el colegio, o el docente asignado a este curso — nunca
    alumno ni tutor, aunque tengan `course:read` sobre el mismo curso."""
    if course.school_id != current.school_id:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    if {"school_admin", "coordinator"} & current.role_codes:
        return
    if "teacher" in current.role_codes and academics_repo.is_teacher_of_course(
        db, course.id, user_id
    ):
        return
    raise ForbiddenError("Solo quien administra el curso puede ver esta información.")


def list_course_students(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, course_id: uuid.UUID
) -> list[tuple]:
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    require_course_staff_access(db, current, user_id, course)
    return academics_repo.list_students_in_course(db, course_id)


def list_enrollable_students(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, course_id: uuid.UUID
) -> list[tuple]:
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    require_course_staff_access(db, current, user_id, course)
    rows = academics_repo.list_students_not_in_course(db, current.school_id, course_id)
    # Sección de cada candidato en el año del curso (matrícula activa), para que
    # la UI pueda ofrecer "seleccionar los de esta sección" sin otra consulta.
    student_ids = [profile.id for profile, _ in rows]
    sections: dict[uuid.UUID, tuple[uuid.UUID, str]] = {}
    if student_ids:
        for student_id, section_id, section_name, grade_name in db.execute(
            select(Enrollment.student_id, Section.id, Section.name, GradeLevel.name)
            .join(Section, Section.id == Enrollment.section_id)
            .join(GradeLevel, GradeLevel.id == Section.grade_level_id)
            .where(
                Enrollment.school_id == current.school_id,
                Enrollment.academic_year_id == course.academic_year_id,
                Enrollment.status == "active",
                Enrollment.student_id.in_(student_ids),
            )
            .order_by(Enrollment.starts_on.desc())
        ):
            sections.setdefault(student_id, (section_id, f"{grade_name} · {section_name}"))
    return [
        (profile, name, *(sections.get(profile.id) or (None, None)))
        for profile, name in rows
    ]


def _require_enrollable_course(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, course_id: uuid.UUID
) -> Course:
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    require_course_staff_access(db, current, user_id, course)

    if course.status == "archived":
        raise UnprocessableError("Este curso está archivado; no admite nuevas matrículas.")
    if not academics_repo.course_has_active_teacher(db, course_id):
        raise UnprocessableError(
            "Este curso no tiene un docente encargado asignado; asigna uno antes de matricular alumnos."
        )
    return course


def _enroll_in_course(db: Session, current: CurrentMembership, course: Course, student) -> bool:
    """Inscribe un alumno ya validado en el curso, sin commit. Devuelve False si ya
    estaba inscrito (idempotente). Si el alumno ya tiene matrícula en la
    sección/año del curso la reutiliza en vez de crear otra."""
    if academics_repo.is_student_enrolled_in_course(db, course.id, student.id):
        return False
    enrollment = academics_repo.find_enrollment(
        db, current.school_id, student.id, course.section_id, course.academic_year_id
    )
    if enrollment is None:
        enrollment = Enrollment(
            school_id=current.school_id,
            academic_year_id=course.academic_year_id,
            student_id=student.id,
            section_id=course.section_id,
            starts_on=date.today(),
        )
        db.add(enrollment)
        db.flush()
    db.add(
        CourseEnrollment(
            school_id=current.school_id,
            course_id=course.id,
            student_id=student.id,
            enrollment_id=enrollment.id,
        )
    )
    db.flush()
    return True


def enroll_student_in_course(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
    student_id: uuid.UUID,
    request_id: str | None,
) -> tuple:
    """Inscribir desde el curso (sección 6/7) es un atajo del mismo flujo que
    create_enrollment, con sección/año ya fijados por el curso: admin/coordinación
    o el docente encargado pueden hacerlo, sin necesitar enrollment:manage. Si el
    alumno ya tiene matrícula en la sección/año de este curso, la reutiliza en vez
    de crear otra (igual criterio que create_enrollment con CourseEnrollment:
    idempotente, nunca rompe por un alumno ya inscrito)."""
    course = _require_enrollable_course(db, current, user_id, course_id)
    student = identity_repo.get_student_profile(db, student_id)
    if student is None or student.school_id != current.school_id:
        raise NotFoundError("El alumno indicado no existe en este colegio.")

    require_open_enrollment_year(db, current.school_id, course.academic_year_id, lock=True)

    if _enroll_in_course(db, current, course, student):
        _record_audit(
            db, current, action="course_enrollment.create", target_type="course",
            target_id=str(course_id), request_id=request_id,
        )
        db.commit()
        db.refresh(student)

    display_name = identity_repo.get_user(db, student.user_id).display_name if student.user_id else None
    return student, display_name


MAX_BATCH_ENROLLMENT = 200


def enroll_students_in_course(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
    student_ids: list[uuid.UUID],
    request_id: str | None,
) -> tuple[list[tuple], int]:
    """Inscripción múltiple desde el curso: mismas reglas que
    enroll_student_in_course, pero todo o nada en una sola transacción — si algún
    alumno no existe en el colegio, no se inscribe ninguno. Los que ya estaban
    inscritos se cuentan aparte y no rompen la operación. Devuelve los alumnos
    inscritos (perfil, nombre) y cuántos ya estaban."""
    unique_ids = list(dict.fromkeys(student_ids))
    if not unique_ids:
        raise UnprocessableError("Selecciona al menos un alumno.")
    if len(unique_ids) > MAX_BATCH_ENROLLMENT:
        raise UnprocessableError(
            f"Puedes inscribir hasta {MAX_BATCH_ENROLLMENT} alumnos por operación."
        )
    course = _require_enrollable_course(db, current, user_id, course_id)

    students = []
    for student_id in unique_ids:
        student = identity_repo.get_student_profile(db, student_id)
        if student is None or student.school_id != current.school_id:
            raise NotFoundError("Uno de los alumnos indicados no existe en este colegio.")
        students.append(student)

    require_open_enrollment_year(db, current.school_id, course.academic_year_id, lock=True)

    enrolled = [student for student in students if _enroll_in_course(db, current, course, student)]
    already = len(students) - len(enrolled)
    if enrolled:
        _record_audit(
            db, current, action="course_enrollment.create_batch", target_type="course",
            target_id=str(course_id), request_id=request_id,
            changes={"student_ids": [str(student.id) for student in enrolled]},
        )
        db.commit()

    names = identity_repo.get_display_names(db, [s.user_id for s in enrolled if s.user_id])
    return [
        (student, names.get(student.user_id) if student.user_id else None) for student in enrolled
    ], already


def rename_course(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    course_id: uuid.UUID,
    name: str,
    request_id: str | None,
) -> Course:
    """Ponerle nombre a un curso es la misma acción de quien lo administra que ver
    su alumnado (sección 6): admin/coordinación, o el docente asignado a este curso
    puntual — nunca el PATCH genérico de /courses/{id} (academics:manage), que
    también mueve sección/materia/año y no debe quedar en manos de un docente."""
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    require_course_staff_access(db, current, user_id, course)

    clean_name = " ".join(name.strip().split())
    if not clean_name:
        raise UnprocessableError("El nombre no puede estar vacío.")

    course.name = clean_name
    _record_audit(
        db, current, action="course.rename", target_type="course",
        target_id=str(course.id), request_id=request_id,
    )
    db.commit()
    db.refresh(course)
    return course


def require_student_access(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, student_id: uuid.UUID
) -> None:
    """Verifica vínculo con el alumno antes de exponer sus matrículas/entregas/notas
    (sección 6): docente solo si comparten un curso, alumno solo su propio perfil,
    tutor solo con vínculo activo. Responde 404 para no revelar existencia ajena."""
    student = identity_repo.get_student_profile(db, student_id)
    if student is None or student.school_id != current.school_id:
        raise NotFoundError("El alumno indicado no existe en este colegio.")

    if {"school_admin", "coordinator"} & current.role_codes:
        return
    if "student" in current.role_codes:
        profile = identity_repo.get_student_profile_by_user(db, current.school_id, user_id)
        if profile and profile.id == student_id:
            return
    if "guardian" in current.role_codes:
        for link in identity_repo.get_active_guardian_links_for_user(
            db, current.school_id, user_id
        ):
            if link.student_id == student_id:
                return
    if "teacher" in current.role_codes:
        taught = academics_repo.list_courses_taught_by(db, current.school_id, user_id)
        for course in taught:
            if academics_repo.is_student_enrolled_in_course(db, course.id, student_id):
                return
    raise NotFoundError("El alumno indicado no existe o no tienes acceso.")


def get_student_detail(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, student_id: uuid.UUID
):
    """Ficha de alumno (sección 6): mismo guard que sus matrículas (require_student_access)
    — admin/coordinación, el docente que comparte un curso con él, su tutor vinculado, o
    el propio alumno. `student.user_id` puede ser None (alumno sin cuenta todavía, ver
    identity/models.py::StudentProfile), en cuyo caso no hay email/display_name reales."""
    require_student_access(db, current, user_id, student_id)
    student = identity_repo.get_student_profile(db, student_id)
    if student is None:
        raise NotFoundError("El alumno indicado no existe en este colegio.")
    student_user = identity_repo.get_user(db, student.user_id) if student.user_id else None
    return student, student_user


def list_courses_for_student(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, student_id: uuid.UUID
) -> list[Course]:
    """Cursos (no archivados) en los que está matriculado este alumno puntual —
    para la ficha del alumno, no el listado general de /courses (que es de "mis
    cursos" según el rol de quien pregunta, ver list_visible_courses)."""
    require_student_access(db, current, user_id, student_id)
    return academics_repo.list_courses_for_students(db, current.school_id, [student_id])


def require_student_billing_access(
    db: Session, current: CurrentMembership, user_id: uuid.UUID, student_id: uuid.UUID
) -> None:
    """Ver el estado de pagos de un alumno (sección nueva, billing) es más sensible
    que sus matrículas/entregas: alcance más angosto que require_student_access —
    admin/coordinación, o el docente que comparte un curso con él. Nunca el propio
    alumno ni su tutor (si se pide exponerles sus pagos, es un endpoint aparte con
    ese alcance explícito). Responde 404, igual criterio que require_student_access."""
    student = identity_repo.get_student_profile(db, student_id)
    if student is None or student.school_id != current.school_id:
        raise NotFoundError("El alumno indicado no existe en este colegio.")

    if {"school_admin", "coordinator"} & current.role_codes:
        return
    if "teacher" in current.role_codes:
        taught = academics_repo.list_courses_taught_by(db, current.school_id, user_id)
        for course in taught:
            if academics_repo.is_student_enrolled_in_course(db, course.id, student_id):
                return
    raise NotFoundError("El alumno indicado no existe o no tienes acceso.")
