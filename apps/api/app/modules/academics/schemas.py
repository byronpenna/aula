from __future__ import annotations

import uuid
from datetime import date, time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

CourseModality = Literal["virtual", "presencial", "mixto"]


class AcademicYearCreate(BaseModel):
    label: str
    starts_on: date
    ends_on: date


class AcademicYearUpdate(BaseModel):
    label: str | None = None
    starts_on: date | None = None
    ends_on: date | None = None


class AcademicYearOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    label: str
    starts_on: date
    ends_on: date
    status: str


class GradingPeriodCreate(BaseModel):
    academic_year_id: uuid.UUID
    name: str
    starts_on: date
    ends_on: date


class GradingPeriodUpdate(BaseModel):
    name: str | None = None
    starts_on: date | None = None
    ends_on: date | None = None


class GradingPeriodOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    academic_year_id: uuid.UUID
    name: str
    starts_on: date
    ends_on: date
    status: str


class GradeLevelCreate(BaseModel):
    name: str
    sort_order: int = 0


class GradeLevelUpdate(BaseModel):
    name: str | None = None
    sort_order: int | None = None


class GradeLevelOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    name: str
    sort_order: int
    status: str


class SectionCreate(BaseModel):
    academic_year_id: uuid.UUID
    grade_level_id: uuid.UUID
    name: str


class SectionUpdate(BaseModel):
    academic_year_id: uuid.UUID | None = None
    grade_level_id: uuid.UUID | None = None
    name: str | None = None


class SectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    academic_year_id: uuid.UUID
    grade_level_id: uuid.UUID
    name: str
    status: str


class SubjectCreate(BaseModel):
    code: str
    name: str


class SubjectUpdate(BaseModel):
    code: str | None = None
    name: str | None = None


class SubjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    code: str
    name: str
    status: str


class SubjectGradeLevelCreate(BaseModel):
    academic_year_id: uuid.UUID
    subject_id: uuid.UUID
    grade_level_id: uuid.UUID


class SubjectGradeLevelUpdate(BaseModel):
    academic_year_id: uuid.UUID | None = None
    subject_id: uuid.UUID | None = None
    grade_level_id: uuid.UUID | None = None


class SubjectGradeLevelOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    academic_year_id: uuid.UUID
    subject_id: uuid.UUID
    grade_level_id: uuid.UUID
    status: str


class CourseCreate(BaseModel):
    section_id: uuid.UUID
    subject_grade_level_id: uuid.UUID
    academic_year_id: uuid.UUID
    starts_on: date
    ends_on: date
    modality: CourseModality = "virtual"


class CourseUpdate(BaseModel):
    section_id: uuid.UUID | None = None
    subject_grade_level_id: uuid.UUID | None = None
    academic_year_id: uuid.UUID | None = None
    starts_on: date | None = None
    ends_on: date | None = None
    modality: CourseModality | None = None


class CourseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    section_id: uuid.UUID
    subject_grade_level_id: uuid.UUID
    academic_year_id: uuid.UUID
    starts_on: date
    ends_on: date
    status: str
    name: str | None = None
    modality: CourseModality
    # Calculado en el router (sección 6): antes de matricular alumnos en un curso debe
    # existir al menos un docente activo asignado; el frontend usa esto para bloquear
    # la matrícula sin necesidad de una llamada aparte por curso.
    teacher_user_ids: list[uuid.UUID] = []


class CourseRename(BaseModel):
    name: str


class CourseScheduleSlotIn(BaseModel):
    weekday: int
    start_time: time
    end_time: time
    location: str | None = None


class CourseScheduleSlotOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    course_id: uuid.UUID
    weekday: int
    start_time: time
    end_time: time
    location: str | None = None


class CourseScheduleSet(BaseModel):
    slots: list[CourseScheduleSlotIn] = []


class CourseTeacherCreate(BaseModel):
    teacher_user_id: uuid.UUID


class CourseTeacherOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    course_id: uuid.UUID
    teacher_user_id: uuid.UUID
    status: str


class EnrollmentCreate(BaseModel):
    academic_year_id: uuid.UUID
    student_id: uuid.UUID
    section_id: uuid.UUID
    starts_on: date
    course_ids: list[uuid.UUID] = []


class EnrollmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    academic_year_id: uuid.UUID
    student_id: uuid.UUID
    section_id: uuid.UUID
    starts_on: date
    ends_on: date | None
    status: str


class CourseEnrollmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    course_id: uuid.UUID
    student_id: uuid.UUID
    status: str


class CourseStudentOut(BaseModel):
    id: uuid.UUID
    student_number: str
    display_name: str | None
    photo_file_id: uuid.UUID | None = None


class CourseEnrollableStudentOut(CourseStudentOut):
    # Sección del alumno en el año del curso (None si no tiene matrícula activa).
    section_id: uuid.UUID | None = None
    section_label: str | None = None


class CourseEnrollStudent(BaseModel):
    student_id: uuid.UUID


class CourseEnrollStudents(BaseModel):
    student_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)


class CourseBatchEnrollOut(BaseModel):
    enrolled: list[CourseStudentOut]
    already_enrolled: int
