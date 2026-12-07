"""Carga masiva de matrículas desde CSV (Matrícula > Carga masiva).

Mismo patrón que la matrícula masiva de Académico (academics/bulk_enrollment.py):
`preview` valida cada fila y devuelve cómo quedaría sin escribir nada, con un
`preview_token` (huella de lo revisado); `apply` vuelve a calcular todo y solo
registra si la huella coincide, en una sola transacción.

Cada fila es una ficha interna completa: queda aprobada, con su alumno, su tutor,
la inscripción en la sección y la matrícula cobrada (primera cuota del plan), tal
como si se hubiera llenado a mano en "Nueva matrícula". Por eso valen las mismas
reglas y se reutiliza `service.register_internal` fila por fila.
"""

from __future__ import annotations

import csv
import hashlib
import io
import uuid
from dataclasses import dataclass, field
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership, get_current_user, require_permission
from app.core.errors import ApiError, ConflictError, UnprocessableError
from app.core.permissions import ADMISSIONS_MANAGE
from app.db.session import get_db
from app.modules.academics import repository as academics_repo
from app.modules.admissions import catalog, enrollment, service
from app.modules.admissions.bulk_columns import COLUMN_BY_KEY, COLUMNS, build, enum_value, plain
from app.modules.admissions.schemas import (
    AdmissionEnrollment,
    AdmissionForm,
    InternalAdmissionCreate,
    MatriculaPayment,
    SchoolUseData,
)
from app.modules.billing import repository as billing_repo
from app.modules.identity.models import User

router = APIRouter(prefix="/admissions/batch", tags=["admissions"])

MAX_ROWS = 300

class AdmissionBatch(BaseModel):
    school_year: int = Field(ge=2000, le=2100)
    payment_plan_id: uuid.UUID
    # Sección de las filas sin columna `seccion`.
    default_section_id: uuid.UUID | None = None
    paid_at: date | None = None
    csv_text: str = Field(min_length=1, max_length=300_000)


class AdmissionBatchApply(AdmissionBatch):
    preview_token: str = Field(min_length=64, max_length=64)


class BatchRow(BaseModel):
    line: int
    name: str
    # create: alumno nuevo · link: alumno que ya existe · error: no se puede registrar
    action: Literal["create", "link", "error"]
    message: str | None = None
    student_number: str | None = None
    academic: str | None = None
    section: str | None = None
    guardian: str | None = None
    guardian_action: Literal["create", "reuse", "batch"] | None = None
    payment: str | None = None


class BatchPreview(BaseModel):
    rows: list[BatchRow]
    preview_token: str
    plan_name: str
    enrollment_fee: str
    created: int = 0


# ---- Lectura del CSV ----


_plain = plain


def _read_csv(text: str) -> list[tuple[int, dict[str, str]]]:
    text = text.removeprefix("﻿").strip()
    if not text:
        raise UnprocessableError("El archivo CSV está vacío.")
    header = text.splitlines()[0]
    separator = ";" if header.count(";") > header.count(",") else ","
    reader = csv.DictReader(io.StringIO(text), delimiter=separator, strict=True)
    rows = []
    try:
        columns = [column.strip().lower() for column in (reader.fieldnames or [])]
        unknown = sorted(set(columns) - set(COLUMN_BY_KEY))
        if unknown:
            raise UnprocessableError(
                "Columnas que no son de la plantilla: " + ", ".join(unknown) + "."
            )
        if len(columns) != len(set(columns)):
            raise UnprocessableError("Hay columnas repetidas en el archivo.")
        missing = [c.key for c in COLUMNS if c.required and c.key not in columns]
        if missing:
            raise UnprocessableError("Faltan columnas obligatorias: " + ", ".join(missing) + ".")
        reader.fieldnames = columns
        for row in reader:
            if None in row or any(value is None for value in row.values()):
                raise UnprocessableError(
                    f"La fila {reader.line_num} tiene un número de columnas incorrecto."
                )
            values = {key: value.strip() for key, value in row.items()}
            if not any(values.values()):
                continue
            rows.append((reader.line_num, values))
            if len(rows) > MAX_ROWS:
                raise UnprocessableError(f"Se permiten hasta {MAX_ROWS} fichas por archivo.")
    except csv.Error as error:
        raise UnprocessableError(
            f"El formato CSV no es válido cerca de la fila {reader.line_num}."
        ) from error
    if not rows:
        raise UnprocessableError("El archivo CSV no contiene fichas.")
    return rows


_GRADE = {"1": "first", "1o": "first", "primero": "first", "primer": "first",
          "primer ano": "first", "2": "second", "2o": "second", "segundo": "second",
          "segundo ano": "second", "3": "third", "3o": "third", "tercero": "third",
          "tercer": "third", "tercer ano": "third"}
_GRADE_NAMES = {"first": "Primer año", "second": "Segundo año", "third": "Tercer año"}


@dataclass
class Catalog:
    tracks: list[dict]

    def track(self, text: str) -> dict | None:
        key = _plain(text)
        exact = [t for t in self.tracks if key in (_plain(t["code"]), _plain(t["name"]))]
        if exact:
            return exact[0]
        partial = [t for t in self.tracks if key and key in _plain(t["name"])]
        return partial[0] if len(partial) == 1 else None

    @staticmethod
    def program(track: dict, text: str) -> dict | None:
        key = _plain(text)
        programs = track["programs"]
        exact = [p for p in programs if key in (_plain(p["code"]), _plain(p["name"]))]
        if exact:
            return exact[0]
        partial = [p for p in programs if key and key in _plain(p["name"])]
        return partial[0] if len(partial) == 1 else None


def _sections(db: Session, school_id: uuid.UUID, year_id: uuid.UUID) -> dict[str, list]:
    """Sección por nombre normalizado: "Primer año · A", "Primer año A" o solo "A"
    (este último solo si no se repite entre grados)."""
    grades = {g.id: g.name for g in academics_repo.list_grade_levels(db, school_id)}
    index: dict[str, list] = {}
    for section in academics_repo.list_sections(db, school_id):
        if section.academic_year_id != year_id or section.status != "active":
            continue
        grade = grades.get(section.grade_level_id, "")
        full = f"{grade} · {section.name}" if grade else section.name
        for key in {_plain(f"{grade} {section.name}"), _plain(section.name)}:
            index.setdefault(key, []).append((section, full))
    return index


@dataclass
class PlannedRow:
    row: BatchRow
    payload: InternalAdmissionCreate | None = None
    match_ids: list[str] = field(default_factory=list)


def _plan(db: Session, current: CurrentMembership, payload: AdmissionBatch):
    school_id = current.school_id
    rows = _read_csv(payload.csv_text)
    year = enrollment.find_academic_year(db, school_id, payload.school_year)
    if year is None:
        raise UnprocessableError(
            f"No existe el año académico {payload.school_year}. Créelo en Académico, con "
            "sus secciones, antes de cargar matrículas."
        )
    plan = billing_repo.get_payment_plan(db, school_id, payload.payment_plan_id)
    installments = billing_repo.list_plan_installments(db, plan.id) if plan else []
    if plan is None or plan.academic_year_id != year.id or not installments:
        raise UnprocessableError(f"Elija un plan de pagos del año {payload.school_year}.")
    fee = installments[0].amount
    sections = _sections(db, school_id, year.id)
    default_section = None
    if payload.default_section_id is not None:
        default_section = academics_repo.get_section(db, school_id, payload.default_section_id)
        if default_section is None or default_section.academic_year_id != year.id:
            raise UnprocessableError(f"La sección elegida no es del año {year.label}.")
    default_name = None
    if default_section is not None:
        section_name, grade_name = enrollment.section_label(db, default_section)
        default_name = f"{grade_name} · {section_name}" if grade_name else section_name
    tracks = Catalog(catalog.get_public_catalog(db, school_id))
    folio = service._next_folio(db, school_id, payload.school_year)

    planned: list[PlannedRow] = []
    seen_numbers: dict[str, int] = {}
    seen_people: dict[tuple, int] = {}
    seen_students: dict[uuid.UUID, int] = {}
    seen_guardians: dict[str, int] = {}
    for line, values in rows:
        name = f"{values.get('nombres', '')} {values.get('apellidos', '')}".strip()
        row = BatchRow(line=line, name=name, action="error")
        entry = PlannedRow(row)
        planned.append(entry)

        def fail(message: str, row=row) -> None:
            row.message = message

        missing = [c.label.lower() for c in COLUMNS if c.required and not values.get(c.key)]
        if missing:
            fail("Falta: " + ", ".join(missing) + ".")
            continue
        form_data, school_use, error = build(values)
        if error:
            fail(error)
            continue
        birth_date = date.fromisoformat(form_data["student"]["birth_date"])
        if birth_date > date.today():
            fail("La fecha de nacimiento no puede ser futura.")
            continue
        grade = _GRADE.get(_plain(values["grado"]).replace("°", "o").replace("º", "o"))
        if grade is None:
            fail("Grado no válido: use 1, 2 o 3 (o primero, segundo, tercero).")
            continue
        track = tracks.track(values["bachillerato"])
        if track is None:
            fail(f"No se reconoce el bachillerato «{values['bachillerato']}».")
            continue
        program = None
        if track["option_label"]:
            if not values.get("opcion"):
                fail(f"Falta {track['option_label'].lower()} para {track['name']}.")
                continue
            program = Catalog.program(track, values["opcion"])
            if program is None:
                fail(f"No se reconoce {track['option_label'].lower()} «{values['opcion']}» "
                     f"de {track['name']}.")
                continue
        elif values.get("opcion"):
            fail(f"{track['name']} no lleva diplomado ni especialidad.")
            continue
        row.academic = " · ".join(
            filter(None, [_GRADE_NAMES[grade], track["name"], program and program["name"]])
        )

        section_text = values.get("seccion", "")
        if section_text:
            found = sections.get(_plain(section_text), [])
            if len(found) != 1:
                fail(
                    f"No se reconoce la sección «{section_text}» en {year.label}."
                    if not found
                    else f"«{section_text}» existe en varios grados; indique el grado y la sección."
                )
                continue
            section, row.section = found[0]
        elif default_section is not None:
            section, row.section = default_section, default_name
        else:
            fail("Falta la sección (columna seccion o la sección por defecto del lote).")
            continue

        method = enum_value("forma_pago", values.get("forma_pago") or "efectivo")
        if method is None:
            fail("Forma de pago no válida: use efectivo o tarjeta.")
            continue
        authorization = values.get("autorizacion") or None
        if method == "card" and not authorization:
            fail("El pago con tarjeta requiere el número de autorización.")
            continue
        row.payment = (
            f"Tarjeta ${fee:.2f} · aut. {authorization}" if method == "card"
            else f"Efectivo ${fee:.2f}"
        )

        try:
            form_data["academic"] = {
                "grade": grade,
                "track": track["code"],
                "program": program["code"] if program else None,
            }
            form = AdmissionForm.model_validate(form_data)
            school_use = SchoolUseData.model_validate(
                {"enrollment_date": payload.paid_at or date.today(), **school_use}
            )
        except ValidationError as error:
            location = ".".join(str(p) for p in error.errors()[0]["loc"])
            label = next((c.label for c in COLUMNS if c.path == location), location)
            fail(f"{label}: dato no válido.")
            continue

        file_number = school_use.file_number
        number = file_number or f"{payload.school_year}-{folio:04d}"
        person = (_plain(values["nombres"]), _plain(values["apellidos"]), birth_date)
        if number in seen_numbers:
            fail(f"El expediente {number} se repite (fila {seen_numbers[number]}).")
            continue
        if person in seen_people:
            fail(f"El alumno se repite en el archivo (fila {seen_people[person]}).")
            continue
        try:
            student = service._match_student(
                db, school_id, first=values["nombres"], last=values["apellidos"],
                birth_date=birth_date, student_number=number,
            )
        except ConflictError as error:
            fail(error.message.split(" Corrija")[0] + " Corrija la columna expediente.")
            continue
        if student is not None and student.id in seen_students:
            fail(f"Es el mismo alumno de la fila {seen_students[student.id]}.")
            continue

        request = InternalAdmissionCreate(
            school_year=payload.school_year,
            form=form,
            school_use=school_use,
            enrollment=AdmissionEnrollment(
                section_id=section.id,
                payment_plan_id=plan.id,
                payment=MatriculaPayment(
                    method=method,
                    amount_tendered=fee if method == "cash" else None,
                    authorization_number=authorization,
                    paid_at=payload.paid_at,
                ),
            ),
        )
        try:
            enrollment.plan_enrollment(
                db, school_id, payload.school_year, student, request.enrollment
            )
        except ApiError as error:
            fail(error.message)
            continue

        guardian_data = form.guardian.model_dump()
        match = service._match_guardian(db, school_id, guardian_data)
        guardian_key = (
            f"dui:{service._digits(form.guardian.dui)}" if form.guardian.dui
            else f"name:{_plain(form.guardian.full_name)}|{service._digits(form.guardian.phone)}"
        )
        row.guardian = form.guardian.full_name
        if match is not None:
            row.guardian_action = "reuse"
        elif guardian_key in seen_guardians:
            row.guardian_action = "batch"
        else:
            row.guardian_action = "create"
            seen_guardians[guardian_key] = line

        row.action = "link" if student is not None else "create"
        row.student_number = student.student_number if student is not None else number
        if student is not None and student.student_number != number:
            row.message = "Ya existe en Alumnos con otro número; se vincula."
        seen_numbers[number] = line
        seen_people[person] = line
        if student is not None:
            seen_students[student.id] = line
        if not file_number:
            folio += 1
        entry.payload = request
        entry.match_ids = [str(student.id if student else None), str(match.id if match else None)]

    fingerprint = hashlib.sha256()
    fingerprint.update(payload.model_dump_json(exclude={"preview_token"}).encode())
    for entry in planned:
        fingerprint.update(entry.row.model_dump_json().encode())
        fingerprint.update("|".join(entry.match_ids).encode())
    preview = BatchPreview(
        rows=[entry.row for entry in planned],
        preview_token=fingerprint.hexdigest(),
        plan_name=plan.name,
        enrollment_fee=f"{fee:.2f}",
    )
    return preview, planned


@router.post("/preview", response_model=BatchPreview)
def preview_batch(
    payload: AdmissionBatch,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> BatchPreview:
    preview, _ = _plan(db, current, payload)
    return preview


@router.post("/apply", response_model=BatchPreview)
def apply_batch(
    payload: AdmissionBatchApply,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
) -> BatchPreview:
    preview, planned = _plan(db, current, payload)
    if preview.preview_token != payload.preview_token:
        raise ConflictError(
            "El lote cambió desde la vista previa. Vuelva a revisarlo antes de confirmar."
        )
    if any(entry.payload is None for entry in planned):
        raise UnprocessableError("Corrija los errores de la vista previa antes de confirmar.")
    for entry in planned:
        service.register_internal(
            db, current, user.id, entry.payload, request.state.request_id,
            source_action="admission.create_batch",
        )
        preview.created += 1
    db.commit()
    return preview
