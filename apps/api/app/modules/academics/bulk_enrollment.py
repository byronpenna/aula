from __future__ import annotations

import csv
import hashlib
import io
import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, require_permission
from app.core.errors import ConflictError, NotFoundError, UnprocessableError
from app.core.permissions import ACADEMICS_MANAGE, ENROLLMENT_MANAGE
from app.db.session import get_db
from app.modules.academics import repository as academics_repo
from app.modules.academics.models import Course, CourseEnrollment, CourseTeacher, Enrollment
from app.modules.academics.service import require_open_enrollment_year, set_academic_year_status
from app.modules.identity.models import StudentProfile
from app.modules.identity.service import record_audit_event

router = APIRouter(tags=["academics"])
MAX_ROWS = 300
Action = Literal["create", "enroll", "transfer", "existing", "error"]


class BatchEnrollment(BaseModel):
    target_section_id: uuid.UUID
    source_section_id: uuid.UUID | None = None
    starts_on: date
    include_courses: bool = True
    csv_text: str | None = Field(default=None, max_length=120000)


class ApplyEnrollment(BatchEnrollment):
    preview_token: str = Field(min_length=64, max_length=64)


class PreviewRow(BaseModel):
    line: int
    student_number: str
    name: str
    action: Action
    message: str | None = None


class BatchPreview(BaseModel):
    rows: list[PreviewRow]
    course_count: int
    preview_token: str
    applied: int = 0


class ClosurePreview(BaseModel):
    year_label: str
    status: str
    students: int
    courses: int


@dataclass
class CsvStudent:
    line: int
    number: str
    first_name: str = ""
    last_name: str = ""


@dataclass
class PlannedStudent:
    row: PreviewRow
    data: CsvStudent
    profile: StudentProfile | None = None
    previous: Enrollment | None = None


def _read_csv(text: str) -> list[CsvStudent]:
    text = text.removeprefix("\ufeff").strip()
    if not text:
        raise UnprocessableError("El archivo CSV está vacío.")
    header = text.splitlines()[0]
    separator = ";" if header.count(";") > header.count(",") else ","
    reader = csv.DictReader(io.StringIO(text), delimiter=separator, strict=True)
    students = []
    try:
        columns = [column.strip().lower() for column in (reader.fieldnames or [])]
        if (
            "matricula" not in columns
            or len(columns) != len(set(columns))
            or set(columns)
            - {
                "matricula",
                "nombres",
                "apellidos",
            }
        ):
            raise UnprocessableError(
                "Usa las columnas matricula, nombres y apellidos de la plantilla."
            )
        reader.fieldnames = columns
        for row in reader:
            if None in row or any(value is None for value in row.values()):
                raise UnprocessableError(
                    f"La fila {reader.line_num} tiene un número de columnas incorrecto."
                )
            values = {key: value.strip() for key, value in row.items()}
            if not any(values.values()):
                continue
            students.append(
                CsvStudent(
                    reader.line_num,
                    values["matricula"],
                    values.get("nombres", ""),
                    values.get("apellidos", ""),
                )
            )
            if len(students) > MAX_ROWS:
                raise UnprocessableError(f"Se permiten hasta {MAX_ROWS} alumnos por lote.")
    except csv.Error as error:
        raise UnprocessableError(
            f"El formato CSV no es válido cerca de la fila {reader.line_num}."
        ) from error
    if not students:
        raise UnprocessableError("El archivo CSV no contiene alumnos.")
    return students


def _plan(db: Session, current: CurrentMembership, payload: BatchEnrollment, *, lock: bool = False):
    school_id = current.school_id
    target = academics_repo.get_section(db, school_id, payload.target_section_id)
    if target is None or target.status != "active":
        raise NotFoundError("La sección de destino no está disponible.")
    year = require_open_enrollment_year(db, school_id, target.academic_year_id, lock=lock)
    if not year.starts_on <= payload.starts_on <= year.ends_on:
        raise UnprocessableError("La fecha de matrícula debe estar dentro del año de destino.")

    source = None
    source_year = None
    if payload.source_section_id is not None:
        source = academics_repo.get_section(db, school_id, payload.source_section_id)
        if source is None:
            raise NotFoundError("La sección de origen no existe en este colegio.")
        if source.id == target.id:
            raise UnprocessableError("Selecciona secciones distintas para el origen y destino.")
        source_year = academics_repo.get_academic_year(db, school_id, source.academic_year_id)
        if source_year is None or (
            source_year.id != year.id and source_year.starts_on >= year.starts_on
        ):
            raise UnprocessableError(
                "Para promover alumnos, selecciona un año de destino posterior."
            )
    elif payload.csv_text is None:
        raise UnprocessableError("Selecciona un archivo CSV o una sección de origen.")

    transfer = source_year is not None and source_year.id == year.id
    if payload.csv_text is not None:
        items = _read_csv(payload.csv_text)
    else:
        assert source is not None
        roster = db.scalars(
            select(StudentProfile.student_number)
            .join(Enrollment, Enrollment.student_id == StudentProfile.id)
            .where(
                StudentProfile.school_id == school_id,
                Enrollment.school_id == school_id,
                Enrollment.academic_year_id == source.academic_year_id,
                Enrollment.section_id == source.id,
                Enrollment.status == "active",
            )
            .distinct()
            .order_by(StudentProfile.student_number)
            .limit(MAX_ROWS + 1)
        ).all()
        if len(roster) > MAX_ROWS:
            raise UnprocessableError(
                f"Usa un CSV para seleccionar hasta {MAX_ROWS} alumnos por lote."
            )
        items = [CsvStudent(i, number) for i, number in enumerate(roster, start=1)]

    profiles = {
        profile.student_number: profile
        for profile in db.scalars(
            select(StudentProfile).where(
                StudentProfile.school_id == school_id,
                StudentProfile.student_number.in_({item.number for item in items}),
            )
        )
    }
    active = defaultdict(list)
    for enrollment in db.scalars(
        select(Enrollment).where(
            Enrollment.school_id == school_id,
            Enrollment.student_id.in_([profile.id for profile in profiles.values()]),
            Enrollment.academic_year_id.in_({year.id, source_year.id if source_year else year.id}),
            Enrollment.status == "active",
        )
    ):
        active[enrollment.student_id, enrollment.academic_year_id].append(enrollment)

    course_ids = []
    if payload.include_courses:
        courses = db.scalars(
            select(Course)
            .where(
                Course.school_id == school_id,
                Course.academic_year_id == year.id,
                Course.section_id == target.id,
                Course.status == "active",
            )
            .order_by(Course.id)
        ).all()
        course_ids = [course.id for course in courses]
        staffed = set(
            db.scalars(
                select(CourseTeacher.course_id).where(
                    CourseTeacher.school_id == school_id,
                    CourseTeacher.course_id.in_(course_ids),
                    CourseTeacher.status == "active",
                )
            )
        )
        if len(staffed) != len(course_ids):
            raise UnprocessableError(
                "Hay cursos activos sin docente en la sección de destino. Asigna sus docentes "
                "o desmarca la inscripción automática antes de continuar."
            )

    seen: set[str] = set()
    planned = []
    for item in items:
        profile = profiles.get(item.number)
        name = " ".join(
            filter(
                None,
                (
                    profile.first_name if profile else item.first_name,
                    profile.last_name if profile else item.last_name,
                ),
            )
        )
        row = PreviewRow(line=item.line, student_number=item.number, name=name, action="error")
        previous = None
        if (
            not item.number
            or max(len(item.number), len(item.first_name), len(item.last_name)) > 150
        ):
            row.message = "La matrícula es obligatoria. Cada campo admite hasta 150 caracteres."
        elif item.number in seen:
            row.message = "La matrícula aparece más de una vez en el lote."
        elif not profile:
            if source is not None or not item.first_name or not item.last_name:
                row.message = (
                    "El número no existe o faltan los nombres y apellidos del alumno nuevo."
                )
            else:
                row.action = "create"
        else:
            destination = active[profile.id, year.id]
            origin = (
                [
                    entry
                    for entry in active[profile.id, source.academic_year_id]
                    if entry.section_id == source.id
                ]
                if source is not None
                else []
            )
            if len(destination) == 1 and destination[0].section_id == target.id:
                row.action = "existing"
                row.message = "Ya cuenta con matrícula activa en la sección de destino."
            elif source is not None and len(origin) != 1:
                row.message = (
                    "El alumno no tiene una sola matrícula activa en la sección de origen."
                )
            elif transfer and len(destination) == 1:
                previous = destination[0]
                if payload.starts_on <= previous.starts_on:
                    row.message = (
                        "La fecha de traslado debe ser posterior al inicio de la matrícula actual."
                    )
                else:
                    row.action = "transfer"
            elif destination:
                row.message = (
                    "Ya tiene otra matrícula activa en el año de destino. Usa un traslado."
                )
            else:
                row.action = "enroll"

        seen.add(item.number)
        planned.append(PlannedStudent(row, item, profile, previous))

    fingerprint = hashlib.sha256()
    fingerprint.update(payload.model_dump_json(exclude={"preview_token"}).encode())
    fingerprint.update(str(course_ids).encode())
    for entry in planned:
        fingerprint.update(entry.row.model_dump_json().encode())
        fingerprint.update(str(entry.profile.id if entry.profile else None).encode())
        fingerprint.update(str(entry.previous.id if entry.previous else None).encode())
    preview = BatchPreview(
        rows=[item.row for item in planned],
        course_count=len(course_ids),
        preview_token=fingerprint.hexdigest(),
    )
    return preview, planned, target, course_ids


@router.post("/enrollments/batch/preview", response_model=BatchPreview)
def preview_batch(
    payload: BatchEnrollment,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ENROLLMENT_MANAGE)),
) -> BatchPreview:
    preview, _, _, _ = _plan(db, current, payload)
    return preview


@router.post("/enrollments/batch/apply", response_model=BatchPreview)
def apply_batch(
    payload: ApplyEnrollment,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ENROLLMENT_MANAGE)),
) -> BatchPreview:
    preview, planned, target, course_ids = _plan(db, current, payload, lock=True)
    if preview.preview_token != payload.preview_token:
        raise ConflictError(
            "El lote cambió desde la vista previa. Vuelve a revisarlo antes de confirmar."
        )
    if any(entry.row.action == "error" for entry in planned):
        raise UnprocessableError("Corrige los errores de la vista previa antes de confirmar.")

    school_id = current.school_id
    try:
        for entry in planned:
            if entry.row.action == "existing":
                continue
            profile = entry.profile
            if profile is None:
                profile = StudentProfile(
                    school_id=school_id,
                    student_number=entry.data.number,
                    first_name=entry.data.first_name,
                    last_name=entry.data.last_name,
                )
                db.add(profile)
                db.flush()
            if entry.previous is not None:
                entry.previous.status = "transferred"
                entry.previous.ends_on = payload.starts_on - timedelta(days=1)
                db.execute(
                    update(CourseEnrollment)
                    .where(
                        CourseEnrollment.school_id == school_id,
                        CourseEnrollment.enrollment_id == entry.previous.id,
                        CourseEnrollment.status == "active",
                    )
                    .values(status="transferred")
                )
            enrollment = Enrollment(
                school_id=school_id,
                student_id=profile.id,
                section_id=target.id,
                academic_year_id=target.academic_year_id,
                starts_on=payload.starts_on,
            )
            db.add(enrollment)
            db.flush()
            db.add_all(
                [
                    CourseEnrollment(
                        school_id=school_id,
                        course_id=course_id,
                        student_id=profile.id,
                        enrollment_id=enrollment.id,
                    )
                    for course_id in course_ids
                ]
            )
            preview.applied += 1
            record_audit_event(
                db,
                school_id=school_id,
                actor_id=current.membership.user_id,
                action=f"enrollment.batch.{entry.row.action}",
                target_type="enrollment",
                target_id=str(enrollment.id),
                changes={
                    "previous_enrollment_id": str(entry.previous.id) if entry.previous else None
                },
                request_id=request.state.request_id,
            )
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise ConflictError(
            "Algún alumno o curso cambió durante el proceso. Genera una nueva vista previa."
        ) from error
    return preview


@router.get("/academic-years/{year_id}/closure", response_model=ClosurePreview)
def preview_closure(
    year_id: uuid.UUID,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> ClosurePreview:
    year = academics_repo.get_academic_year(db, current.school_id, year_id)
    if year is None:
        raise NotFoundError("El año académico indicado no existe en este colegio.")
    return ClosurePreview(
        year_label=year.label,
        status=year.status,
        students=db.scalar(
            select(func.count(func.distinct(Enrollment.student_id))).where(
                Enrollment.school_id == current.school_id,
                Enrollment.academic_year_id == year.id,
            )
        )
        or 0,
        courses=db.scalar(
            select(func.count())
            .select_from(Course)
            .where(
                Course.school_id == current.school_id,
                Course.academic_year_id == year.id,
            )
        )
        or 0,
    )


@router.post("/academic-years/{year_id}/closure", response_model=ClosurePreview)
def close_year(
    year_id: uuid.UUID,
    request: Request,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ACADEMICS_MANAGE)),
) -> ClosurePreview:
    set_academic_year_status(db, current, year_id, "archived", request.state.request_id)
    return preview_closure(year_id, db, current)
