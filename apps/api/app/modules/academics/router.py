from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.deps import CurrentMembership, get_current_user, require_permission
from app.core.errors import NotFoundError
from app.core.permissions import ACADEMICS_MANAGE, COURSE_READ, ENROLLMENT_MANAGE
from app.db.session import get_db
from app.modules.academics import repository as academics_repo
from app.modules.academics import service as academics_service
from app.modules.academics.models import (
    AcademicYear,
    Course,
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
    AcademicYearOut,
    AcademicYearUpdate,
    CourseBatchEnrollOut,
    CourseCreate,
    CourseEnrollableStudentOut,
    CourseEnrollStudent,
    CourseEnrollStudents,
    CourseOut,
    CourseRename,
    CourseScheduleSet,
    CourseScheduleSlotOut,
    CourseStudentOut,
    CourseTeacherCreate,
    CourseTeacherOut,
    CourseUpdate,
    EnrollmentCreate,
    EnrollmentOut,
    GradeLevelCreate,
    GradeLevelOut,
    GradeLevelUpdate,
    GradingPeriodCreate,
    GradingPeriodOut,
    GradingPeriodUpdate,
    SectionCreate,
    SectionOut,
    SectionUpdate,
    SubjectCreate,
    SubjectGradeLevelCreate,
    SubjectGradeLevelOut,
    SubjectGradeLevelUpdate,
    SubjectOut,
    SubjectUpdate,
)
from app.modules.calendar_sync import service as calendar_sync_service
from app.modules.calendar_sync.schemas import CourseGoogleSyncOut
from app.modules.identity.models import User
from app.modules.identity.schemas import StudentDetailOut

router = APIRouter(tags=["academics"])


def _course_out(db: Session, course: Course) -> CourseOut:
    out = CourseOut.model_validate(course)
    out.teacher_user_ids = academics_repo.list_active_teacher_ids_for_course(db, course.id)
    return out


@router.post("/academic-years", response_model=AcademicYearOut)
def create_academic_year(
    payload: AcademicYearCreate,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> AcademicYear:
    year = academics_service.create_academic_year(
        db, current, payload, request.state.request_id
    )
    return year


@router.get("/academic-years", response_model=list[AcademicYearOut])
def list_academic_years(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[AcademicYear]:
    return academics_repo.list_academic_years(db, current.school_id)


@router.patch("/academic-years/{year_id}", response_model=AcademicYearOut)
def update_academic_year(
    year_id: uuid.UUID,
    payload: AcademicYearUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> AcademicYear:
    return academics_service.update_academic_year(
        db, current, year_id, payload, request.state.request_id
    )


@router.post("/academic-years/{year_id}/archive", response_model=AcademicYearOut)
def archive_academic_year(
    year_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> AcademicYear:
    return academics_service.set_academic_year_status(
        db, current, year_id, "archived", request.state.request_id
    )


@router.post("/academic-years/{year_id}/activate", response_model=AcademicYearOut)
def activate_academic_year(
    year_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> AcademicYear:
    return academics_service.set_academic_year_status(
        db, current, year_id, "active", request.state.request_id
    )


@router.post("/grading-periods", response_model=GradingPeriodOut)
def create_grading_period(
    payload: GradingPeriodCreate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> GradingPeriod:
    return academics_service.create_grading_period(
        db, current, payload.academic_year_id, payload.name, payload.starts_on, payload.ends_on
    )


@router.get("/grading-periods", response_model=list[GradingPeriodOut])
def list_grading_periods(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[GradingPeriod]:
    return academics_repo.list_grading_periods(db, current.school_id)


@router.patch("/grading-periods/{grading_period_id}", response_model=GradingPeriodOut)
def update_grading_period(
    grading_period_id: uuid.UUID,
    payload: GradingPeriodUpdate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> GradingPeriod:
    return academics_service.update_grading_period(db, current, grading_period_id, payload)


@router.post("/grading-periods/{grading_period_id}/archive", response_model=GradingPeriodOut)
def archive_grading_period(
    grading_period_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> GradingPeriod:
    return academics_service.set_grading_period_status(db, current, grading_period_id, "archived")


@router.post("/grading-periods/{grading_period_id}/activate", response_model=GradingPeriodOut)
def activate_grading_period(
    grading_period_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> GradingPeriod:
    return academics_service.set_grading_period_status(db, current, grading_period_id, "active")


@router.post("/grade-levels", response_model=GradeLevelOut)
def create_grade_level(
    payload: GradeLevelCreate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> GradeLevel:
    return academics_service.create_grade_level(db, current, payload.name, payload.sort_order)


@router.get("/grade-levels", response_model=list[GradeLevelOut])
def list_grade_levels(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[GradeLevel]:
    return academics_repo.list_grade_levels(db, current.school_id)


@router.patch("/grade-levels/{grade_level_id}", response_model=GradeLevelOut)
def update_grade_level(
    grade_level_id: uuid.UUID,
    payload: GradeLevelUpdate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> GradeLevel:
    return academics_service.update_grade_level(db, current, grade_level_id, payload)


@router.post("/grade-levels/{grade_level_id}/archive", response_model=GradeLevelOut)
def archive_grade_level(
    grade_level_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> GradeLevel:
    return academics_service.set_grade_level_status(db, current, grade_level_id, "archived")


@router.post("/grade-levels/{grade_level_id}/activate", response_model=GradeLevelOut)
def activate_grade_level(
    grade_level_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> GradeLevel:
    return academics_service.set_grade_level_status(db, current, grade_level_id, "active")


@router.post("/subjects", response_model=SubjectOut)
def create_subject(
    payload: SubjectCreate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> Subject:
    return academics_service.create_subject(db, current, payload.code, payload.name)


@router.get("/subjects", response_model=list[SubjectOut])
def list_subjects(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[Subject]:
    return academics_repo.list_subjects(db, current.school_id)


@router.patch("/subjects/{subject_id}", response_model=SubjectOut)
def update_subject(
    subject_id: uuid.UUID,
    payload: SubjectUpdate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> Subject:
    return academics_service.update_subject(db, current, subject_id, payload)


@router.post("/subjects/{subject_id}/archive", response_model=SubjectOut)
def archive_subject(
    subject_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> Subject:
    return academics_service.set_subject_status(db, current, subject_id, "archived")


@router.post("/subjects/{subject_id}/activate", response_model=SubjectOut)
def activate_subject(
    subject_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> Subject:
    return academics_service.set_subject_status(db, current, subject_id, "active")


@router.post("/subject-grade-levels", response_model=SubjectGradeLevelOut)
def create_subject_grade_level(
    payload: SubjectGradeLevelCreate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> SubjectGradeLevel:
    return academics_service.create_subject_grade_level(
        db, current, payload.academic_year_id, payload.subject_id, payload.grade_level_id
    )


@router.get("/subject-grade-levels", response_model=list[SubjectGradeLevelOut])
def list_subject_grade_levels(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[SubjectGradeLevel]:
    return academics_repo.list_subject_grade_levels(db, current.school_id)


@router.patch("/subject-grade-levels/{subject_grade_level_id}", response_model=SubjectGradeLevelOut)
def update_subject_grade_level(
    subject_grade_level_id: uuid.UUID,
    payload: SubjectGradeLevelUpdate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> SubjectGradeLevel:
    return academics_service.update_subject_grade_level(
        db, current, subject_grade_level_id, payload
    )


@router.post(
    "/subject-grade-levels/{subject_grade_level_id}/archive", response_model=SubjectGradeLevelOut
)
def archive_subject_grade_level(
    subject_grade_level_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> SubjectGradeLevel:
    return academics_service.set_subject_grade_level_status(
        db, current, subject_grade_level_id, "archived"
    )


@router.post(
    "/subject-grade-levels/{subject_grade_level_id}/activate", response_model=SubjectGradeLevelOut
)
def activate_subject_grade_level(
    subject_grade_level_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> SubjectGradeLevel:
    return academics_service.set_subject_grade_level_status(
        db, current, subject_grade_level_id, "active"
    )


@router.post("/sections", response_model=SectionOut)
def create_section(
    payload: SectionCreate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> Section:
    return academics_service.create_section(
        db, current, payload.academic_year_id, payload.grade_level_id, payload.name
    )


@router.get("/sections", response_model=list[SectionOut])
def list_sections(
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[Section]:
    return academics_repo.list_sections(db, current.school_id)


@router.patch("/sections/{section_id}", response_model=SectionOut)
def update_section(
    section_id: uuid.UUID,
    payload: SectionUpdate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> Section:
    return academics_service.update_section(db, current, section_id, payload)


@router.post("/sections/{section_id}/archive", response_model=SectionOut)
def archive_section(
    section_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> Section:
    return academics_service.set_section_status(db, current, section_id, "archived")


@router.post("/sections/{section_id}/activate", response_model=SectionOut)
def activate_section(
    section_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> Section:
    return academics_service.set_section_status(db, current, section_id, "active")


@router.post("/courses", response_model=CourseOut)
def create_course(
    payload: CourseCreate,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> CourseOut:
    course = academics_service.create_course(
        db,
        current,
        payload.section_id,
        payload.subject_grade_level_id,
        payload.academic_year_id,
        payload.starts_on,
        payload.ends_on,
        request.state.request_id,
        modality=payload.modality,
    )
    return _course_out(db, course)


@router.patch("/courses/{course_id}", response_model=CourseOut)
def update_course(
    course_id: uuid.UUID,
    payload: CourseUpdate,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> CourseOut:
    course = academics_service.update_course(
        db, current, course_id, payload, request.state.request_id
    )
    return _course_out(db, course)


@router.post("/courses/{course_id}/archive", response_model=CourseOut)
def archive_course(
    course_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> CourseOut:
    course = academics_service.archive_course(db, current, course_id, request.state.request_id)
    return _course_out(db, course)


@router.post("/courses/{course_id}/activate", response_model=CourseOut)
def activate_course(
    course_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> CourseOut:
    course = academics_service.activate_course(db, current, course_id, request.state.request_id)
    return _course_out(db, course)


@router.get("/courses", response_model=list[CourseOut])
def list_courses(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[CourseOut]:
    courses = academics_service.list_visible_courses(db, current, user.id)
    return [_course_out(db, course) for course in courses]


@router.get("/courses/{course_id}", response_model=CourseOut)
def get_course(
    course_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> CourseOut:
    course = academics_repo.get_course(db, current.school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    academics_service.require_course_access(db, current, user.id, course)
    return _course_out(db, course)


@router.get("/courses/{course_id}/students", response_model=list[CourseStudentOut])
def list_course_students(
    course_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[CourseStudentOut]:
    """Solo lectura (sección 6): quien administra el curso ve quién está
    matriculado, nunca edita el nombre del alumno desde aquí — eso es
    users:manage, un flujo aparte en /admin/users."""
    rows = academics_service.list_course_students(db, current, user.id, course_id)
    return [
        CourseStudentOut(
            id=profile.id,
            student_number=profile.student_number,
            display_name=name,
            photo_file_id=profile.photo_file_id,
        )
        for profile, name in rows
    ]


@router.patch("/courses/{course_id}/name", response_model=CourseOut)
def rename_course(
    course_id: uuid.UUID,
    payload: CourseRename,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> CourseOut:
    course = academics_service.rename_course(
        db, current, user.id, course_id, payload.name, request.state.request_id
    )
    return _course_out(db, course)


@router.get(
    "/courses/{course_id}/enrollable-students", response_model=list[CourseEnrollableStudentOut]
)
def list_enrollable_students(
    course_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[CourseEnrollableStudentOut]:
    """Candidatos para "Inscribir alumnos" (sección 6): alumnado del colegio que
    todavía no está en este curso, con su sección en el año del curso."""
    rows = academics_service.list_enrollable_students(db, current, user.id, course_id)
    return [
        CourseEnrollableStudentOut(
            id=profile.id,
            student_number=profile.student_number,
            display_name=name,
            photo_file_id=profile.photo_file_id,
            section_id=section_id,
            section_label=section_label,
        )
        for profile, name, section_id, section_label in rows
    ]


@router.post("/courses/{course_id}/students/batch", response_model=CourseBatchEnrollOut)
def enroll_course_students(
    course_id: uuid.UUID,
    payload: CourseEnrollStudents,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> CourseBatchEnrollOut:
    """Inscripción múltiple desde el curso, todo o nada (ver
    academics_service.enroll_students_in_course)."""
    enrolled, already = academics_service.enroll_students_in_course(
        db, current, user.id, course_id, payload.student_ids, request.state.request_id
    )
    return CourseBatchEnrollOut(
        enrolled=[
            CourseStudentOut(
                id=profile.id,
                student_number=profile.student_number,
                display_name=name,
                photo_file_id=profile.photo_file_id,
            )
            for profile, name in enrolled
        ],
        already_enrolled=already,
    )


@router.post("/courses/{course_id}/students", response_model=CourseStudentOut)
def enroll_course_student(
    course_id: uuid.UUID,
    payload: CourseEnrollStudent,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> CourseStudentOut:
    """Atajo de matrícula scopeado a este curso (sección 6/7): admin/coordinación o
    el docente encargado, sin necesitar enrollment:manage — ver
    academics_service.enroll_student_in_course."""
    profile, name = academics_service.enroll_student_in_course(
        db, current, user.id, course_id, payload.student_id, request.state.request_id
    )
    return CourseStudentOut(id=profile.id, student_number=profile.student_number, display_name=name)


@router.post("/courses/{course_id}/teachers", response_model=CourseTeacherOut)
def assign_course_teacher(
    course_id: uuid.UUID,
    payload: CourseTeacherCreate,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> CourseTeacher:
    return academics_service.assign_teacher(db, current, course_id, payload.teacher_user_id)


@router.post("/enrollments", response_model=EnrollmentOut)
def create_enrollment(
    payload: EnrollmentCreate,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ENROLLMENT_MANAGE)),
) -> Enrollment:
    return academics_service.create_enrollment(db, current, payload, request.state.request_id)


@router.get("/students/{student_id}/enrollments", response_model=list[EnrollmentOut])
def list_student_enrollments(
    student_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[Enrollment]:
    academics_service.require_student_access(db, current, user.id, student_id)
    return academics_repo.list_enrollments_for_student(db, current.school_id, student_id)


@router.get("/students/{student_id}", response_model=StudentDetailOut)
def get_student_detail(
    student_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> StudentDetailOut:
    student, student_user = academics_service.get_student_detail(db, current, user.id, student_id)
    return StudentDetailOut(
        id=student.id,
        student_number=student.student_number,
        display_name=student_user.display_name if student_user else None,
        email=student_user.email if student_user else None,
        photo_file_id=student.photo_file_id,
    )


@router.get("/students/{student_id}/courses", response_model=list[CourseOut])
def list_student_courses(
    student_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[CourseOut]:
    courses = academics_service.list_courses_for_student(db, current, user.id, student_id)
    return [_course_out(db, course) for course in courses]


@router.get("/courses/{course_id}/google-sync", response_model=CourseGoogleSyncOut)
def get_course_google_sync(
    course_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> CourseGoogleSyncOut:
    return calendar_sync_service.get_course_sync_status(db, current, user.id, course_id)


@router.post("/courses/{course_id}/google-sync", response_model=CourseGoogleSyncOut)
def sync_course_google_calendar(
    course_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
    settings: Settings = Depends(get_settings),
) -> CourseGoogleSyncOut:
    """Autoservicio (igual criterio que `/courses/{id}/schedule` de solo lectura):
    cualquiera con acceso al curso sincroniza SU PROPIA copia a SU PROPIA cuenta
    de Google, nunca requiere academics:manage."""
    calendar_sync_service.sync_course(db, settings, current, user.id, course_id)
    return calendar_sync_service.get_course_sync_status(db, current, user.id, course_id)


@router.delete("/courses/{course_id}/google-sync", status_code=204, response_model=None)
def unsync_course_google_calendar(
    course_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
    settings: Settings = Depends(get_settings),
) -> None:
    calendar_sync_service.unsync_course(db, settings, current, user.id, course_id)


@router.get("/courses/{course_id}/schedule", response_model=list[CourseScheduleSlotOut])
def get_course_schedule(
    course_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(COURSE_READ)),
) -> list[CourseScheduleSlot]:
    """Cualquiera con acceso al curso lo ve (alumno/tutor incluidos, igual
    criterio que calendar-events) — para que el horario aparezca en el
    calendario del alumno sin necesitar academics:manage."""
    return academics_service.get_course_schedule(db, current, user.id, course_id)


@router.put("/courses/{course_id}/schedule", response_model=list[CourseScheduleSlotOut])
def set_course_schedule(
    course_id: uuid.UUID,
    payload: CourseScheduleSet,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> list[CourseScheduleSlot]:
    return academics_service.set_course_schedule(
        db, current, course_id, payload.slots, request.state.request_id
    )
