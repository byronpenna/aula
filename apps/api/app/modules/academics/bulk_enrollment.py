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
from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, require_permission
from app.core.errors import ConflictError, NotFoundError, UnprocessableError
from app.core.permissions import ACADEMICS_MANAGE, ENROLLMENT_MANAGE
from app.db.session import get_db
from app.modules.academics import repository as academics_repo
from app.modules.academics.models import Course, CourseEnrollment, CourseTeacher, Enrollment
from app.modules.academics.service import require_open_enrollment_year, set_academic_year_status
from app.modules.identity.models import GuardianProfile, GuardianStudentLink, StudentProfile
from app.modules.identity.service import record_audit_event

router = APIRouter(tags=["academics"])
MAX_ROWS = 300
Action = Literal["create", "enroll", "transfer", "existing", "error"]


CSV_COLUMNS = (
    "matricula",
    "nombres",
    "apellidos",
    "fecha_nacimiento",
    "tutor_nombre",
    "tutor_parentesco",
    "tutor_telefono",
    "tutor_correo",
    "tutor_dui",
)


class BatchEnrollment(BaseModel):
    target_section_id: uuid.UUID
    source_section_id: uuid.UUID | None = None
    starts_on: date
    include_courses: bool = True
    csv_text: str | None = Field(default=None, max_length=120000)
    # Matrículas de alumnos ya registrados cuyos datos distintos (`conflicts` de la
    # vista previa) se deben reemplazar con los del CSV. Es una decisión de quien
    # importa, no parte del plan: no entra en el preview_token.
    overwrite_student_numbers: list[str] = Field(default_factory=list, max_length=MAX_ROWS)


class ApplyEnrollment(BatchEnrollment):
    preview_token: str = Field(min_length=64, max_length=64)


class FieldChange(BaseModel):
    field: str
    label: str
    current: str | None = None
    incoming: str


class PreviewRow(BaseModel):
    line: int
    student_number: str
    name: str
    action: Action
    message: str | None = None
    # Datos que se completan solos porque el registro actual está vacío (o el
    # tutor se crea/vincula), y datos distintos a los registrados que solo se
    # aplican si la matrícula va en `overwrite_student_numbers`.
    updates: list[FieldChange] = Field(default_factory=list)
    conflicts: list[FieldChange] = Field(default_factory=list)


class BatchPreview(BaseModel):
    rows: list[PreviewRow]
    course_count: int
    preview_token: str
    applied: int = 0
    updated: int = 0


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
    birth_date: str = ""
    guardian_name: str = ""
    guardian_relationship: str = ""
    guardian_phone: str = ""
    guardian_email: str = ""
    guardian_dui: str = ""

    def has_guardian(self) -> bool:
        return any(
            (
                self.guardian_name,
                self.guardian_relationship,
                self.guardian_phone,
                self.guardian_email,
                self.guardian_dui,
            )
        )

    def guardian_key(self) -> str:
        # Hermanos con el mismo tutor en un lote deben compartir una sola ficha.
        if self.guardian_dui:
            return f"dui:{self.guardian_dui}"
        if self.guardian_email:
            return f"email:{self.guardian_email.lower()}"
        return f"name:{self.guardian_name.lower()}|{self.guardian_phone}"


@dataclass
class PlannedStudent:
    row: PreviewRow
    data: CsvStudent
    profile: StudentProfile | None = None
    previous: Enrollment | None = None
    birth_date: date | None = None
    guardian: GuardianProfile | None = None
    link: GuardianStudentLink | None = None


def _parse_date(value: str) -> date | None:
    """Acepta AAAA-MM-DD y DD/MM/AAAA (o DD-MM-AAAA), el formato habitual de Excel en
    español. Devuelve None si el texto no es una fecha válida."""
    value = value.strip()
    try:
        if len(value) == 10 and value[4] == "-":
            return date.fromisoformat(value)
        parts = value.replace("-", "/").split("/")
        if len(parts) == 3 and len(parts[2]) == 4:
            return date(int(parts[2]), int(parts[1]), int(parts[0]))
    except ValueError:
        return None
    return None


def _text(value: object) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, date):
        return value.isoformat()
    return str(value)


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
            or set(columns) - set(CSV_COLUMNS)
        ):
            raise UnprocessableError(
                "Usa las columnas de la plantilla: " + ", ".join(CSV_COLUMNS) + "."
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
                    values.get("fecha_nacimiento", ""),
                    values.get("tutor_nombre", ""),
                    values.get("tutor_parentesco", ""),
                    values.get("tutor_telefono", ""),
                    values.get("tutor_correo", ""),
                    values.get("tutor_dui", ""),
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


def _compare(row: PreviewRow, field: str, label: str, current: object, incoming: object) -> None:
    """Clasifica un dato del CSV frente al registrado: vacío en el sistema se
    completa (`updates`); distinto queda a decisión de quien importa (`conflicts`)."""
    incoming_text = _text(incoming)
    if incoming_text is None:
        return
    current_text = _text(current)
    if current_text is None:
        row.updates.append(FieldChange(field=field, label=label, incoming=incoming_text))
    elif current_text.strip().casefold() != incoming_text.strip().casefold():
        row.conflicts.append(
            FieldChange(field=field, label=label, current=current_text, incoming=incoming_text)
        )


def _plan_data(
    entry: PlannedStudent,
    by_dui: dict[str, GuardianProfile],
    by_email: dict[str, GuardianProfile],
    links: dict[tuple[uuid.UUID, uuid.UUID], GuardianStudentLink],
) -> None:
    item, row, profile = entry.data, entry.row, entry.profile
    problems = []
    if item.birth_date:
        entry.birth_date = _parse_date(item.birth_date)
        if entry.birth_date is None or entry.birth_date > date.today():
            problems.append("La fecha de nacimiento no es válida (usa DD/MM/AAAA).")
    if item.guardian_email and "@" not in item.guardian_email:
        problems.append("El correo del tutor no es válido.")
    if item.has_guardian():
        guardian = by_dui.get(item.guardian_dui) if item.guardian_dui else None
        if guardian is None and item.guardian_email:
            guardian = by_email.get(item.guardian_email.lower())
        entry.guardian = guardian
        if guardian is None and not item.guardian_name:
            problems.append("Falta tutor_nombre para registrar al tutor nuevo.")
    if problems:
        previous_message = row.message if row.action == "error" else None
        row.message = " ".join(filter(None, (previous_message, *problems)))
        row.action = "error"
        return
    if row.action == "error":
        return

    if profile is not None:
        _compare(row, "nombres", "Nombres", profile.first_name, item.first_name)
        _compare(row, "apellidos", "Apellidos", profile.last_name, item.last_name)
        _compare(
            row, "fecha_nacimiento", "Fecha de nacimiento", profile.birth_date, entry.birth_date
        )
    if not item.has_guardian():
        return
    guardian = entry.guardian
    relationship = item.guardian_relationship or "tutor"
    guardian_name = guardian.full_name if guardian else item.guardian_name
    if guardian is None:
        row.updates.append(
            FieldChange(field="tutor", label="Registrar tutor", incoming=item.guardian_name)
        )
    else:
        _compare(row, "tutor_nombre", "Nombre del tutor", guardian.full_name, item.guardian_name)
        _compare(row, "tutor_telefono", "Teléfono del tutor", guardian.phone, item.guardian_phone)
        _compare(row, "tutor_correo", "Correo del tutor", guardian.email, item.guardian_email)
        _compare(row, "tutor_dui", "DUI del tutor", guardian.national_id, item.guardian_dui)
        if profile is not None:
            entry.link = links.get((guardian.id, profile.id))
    if entry.link is None:
        row.updates.append(
            FieldChange(
                field="tutor_vinculo",
                label="Vincular tutor",
                incoming=f"{guardian_name} ({relationship})",
            )
        )
    else:
        _compare(
            row,
            "tutor_parentesco",
            "Parentesco",
            entry.link.relationship_label,
            item.guardian_relationship,
        )


def _apply_data(
    db: Session,
    school_id: uuid.UUID,
    entry: PlannedStudent,
    overwrite: set[str],
    created_guardians: dict[str, GuardianProfile],
    starts_on: date,
) -> list[str]:
    """Aplica los datos de la fila al alumno ya persistido y devuelve los campos
    cambiados. Los `conflicts` solo se aplican si la matrícula va en `overwrite`."""
    item, row, profile = entry.data, entry.row, entry.profile
    assert profile is not None
    allowed = {change.field for change in row.updates}
    if row.student_number in overwrite:
        allowed |= {change.field for change in row.conflicts}
    changed = [field for field in ("nombres", "apellidos", "fecha_nacimiento") if field in allowed]
    if "nombres" in allowed:
        profile.first_name = item.first_name
    if "apellidos" in allowed:
        profile.last_name = item.last_name
    if "fecha_nacimiento" in allowed:
        profile.birth_date = entry.birth_date
    if not item.has_guardian():
        return changed

    guardian = entry.guardian
    if guardian is None:
        keys = [item.guardian_key()]
        if item.guardian_email:
            keys.append(f"email:{item.guardian_email.lower()}")
        guardian = next((created_guardians[k] for k in keys if k in created_guardians), None)
        if guardian is None:
            guardian = GuardianProfile(
                school_id=school_id,
                full_name=item.guardian_name,
                phone=item.guardian_phone or None,
                email=item.guardian_email or None,
                national_id=item.guardian_dui or None,
            )
            db.add(guardian)
            db.flush()
            changed.append("tutor")
        for key in keys:
            created_guardians[key] = guardian
    else:
        for field, attribute, value in (
            ("tutor_nombre", "full_name", item.guardian_name),
            ("tutor_telefono", "phone", item.guardian_phone),
            ("tutor_correo", "email", item.guardian_email),
            ("tutor_dui", "national_id", item.guardian_dui),
        ):
            if field in allowed:
                setattr(guardian, attribute, value)
                changed.append(field)
    if entry.link is None:
        db.add(
            GuardianStudentLink(
                school_id=school_id,
                guardian_id=guardian.id,
                student_id=profile.id,
                relationship_label=item.guardian_relationship or "tutor",
                status="active",
                valid_from=starts_on,
            )
        )
        changed.append("tutor_vinculo")
    elif "tutor_parentesco" in allowed:
        entry.link.relationship_label = item.guardian_relationship
        changed.append("tutor_parentesco")
    return changed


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

    guardian_duis = {item.guardian_dui for item in items if item.guardian_dui}
    guardian_emails = {item.guardian_email.lower() for item in items if item.guardian_email}
    guardians = (
        db.scalars(
            select(GuardianProfile).where(
                GuardianProfile.school_id == school_id,
                or_(
                    GuardianProfile.national_id.in_(guardian_duis),
                    func.lower(GuardianProfile.email).in_(guardian_emails),
                ),
            )
        ).all()
        if guardian_duis or guardian_emails
        else []
    )
    by_dui = {g.national_id: g for g in guardians if g.national_id}
    by_email = {g.email.lower(): g for g in guardians if g.email}
    links = {
        (link.guardian_id, link.student_id): link
        for link in db.scalars(
            select(GuardianStudentLink).where(
                GuardianStudentLink.school_id == school_id,
                GuardianStudentLink.status == "active",
                GuardianStudentLink.student_id.in_([p.id for p in profiles.values()]),
            )
        )
    }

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
            or max(
                len(item.number),
                len(item.first_name),
                len(item.last_name),
                len(item.guardian_name),
                len(item.guardian_relationship),
                len(item.guardian_phone),
                len(item.guardian_email),
                len(item.guardian_dui),
            )
            > 150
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
        entry = PlannedStudent(row, item, profile, previous)
        _plan_data(entry, by_dui, by_email, links)
        planned.append(entry)

    fingerprint = hashlib.sha256()
    fingerprint.update(
        payload.model_dump_json(exclude={"preview_token", "overwrite_student_numbers"}).encode()
    )
    fingerprint.update(str(course_ids).encode())
    for entry in planned:
        fingerprint.update(entry.row.model_dump_json().encode())
        fingerprint.update(str(entry.profile.id if entry.profile else None).encode())
        fingerprint.update(str(entry.previous.id if entry.previous else None).encode())
        fingerprint.update(str(entry.guardian.id if entry.guardian else None).encode())
        fingerprint.update(str(entry.link.id if entry.link else None).encode())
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
    overwrite = set(payload.overwrite_student_numbers)
    created_guardians: dict[str, GuardianProfile] = {}
    try:
        for entry in planned:
            profile = entry.profile
            if profile is None:
                profile = StudentProfile(
                    school_id=school_id,
                    student_number=entry.data.number,
                    first_name=entry.data.first_name,
                    last_name=entry.data.last_name,
                    birth_date=entry.birth_date,
                )
                db.add(profile)
                db.flush()
                entry.profile = profile
            changed = _apply_data(
                db, school_id, entry, overwrite, created_guardians, payload.starts_on
            )
            if changed and entry.row.action != "create":
                preview.updated += 1
                record_audit_event(
                    db,
                    school_id=school_id,
                    actor_id=current.membership.user_id,
                    action="student_profile.batch_update",
                    target_type="student_profile",
                    target_id=str(profile.id),
                    changes={"fields": changed},
                    request_id=request.state.request_id,
                )
            if entry.row.action == "existing":
                continue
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
