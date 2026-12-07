"""Forma del formulario "Solicitud de matrícula" (secciones 01–09 del impreso).

Los textos libres tienen tope de largo porque el endpoint público no exige sesión:
el tope es la única defensa contra cuerpos enormes además del token del enlace.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

Short = Annotated[str, Field(max_length=120)]
Medium = Annotated[str, Field(max_length=300)]
Long = Annotated[str, Field(max_length=2000)]
Required = Annotated[str, Field(min_length=1, max_length=120)]
# Sin dependencia de email-validator: basta con descartar lo evidentemente mal escrito.
Email = Annotated[str, Field(max_length=200, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")]

EntryType = Literal["new", "returning", "reentry"]
Grade = Literal["first", "second", "third"]
# Tipo de bachillerato y opción: códigos del catálogo configurable del colegio
# (`AdmissionTrack` / `AdmissionProgram`). El formato se valida aquí; que existan
# y estén activos lo valida el service contra la base de datos.
CatalogCode = Annotated[str, Field(min_length=1, max_length=60, pattern=r"^[a-z0-9_]+$")]
HowHeard = Literal["referral", "social", "visit", "expotecnia", "open_house", "other"]
ApplicationStatus = Literal["pending_review", "approved", "rejected"]
ApplicationSource = Literal["internal", "public"]


def _blank_to_none(value):
    if isinstance(value, str):
        value = value.strip()
        return value or None
    return value


class _Section(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class StudentData(_Section):
    first_names: Required
    last_names: Required
    nie: Short | None = None
    dui: Short | None = None
    birth_date: date
    nationality: Short | None = None
    sex: Literal["M", "F"]
    phone: Short | None = None
    email: Email | None = None

    _blank = field_validator("email", mode="before")(_blank_to_none)


class ResidenceData(_Section):
    address: Medium | None = None
    department: Short | None = None
    municipality: Short | None = None
    district: Short | None = None
    zone: Literal["urban", "rural"] | None = None
    transport: Literal["own", "public", "family", "other"] | None = None
    transport_other: Short | None = None
    previous_school: Medium | None = None
    last_grade_passed: Short | None = None
    current_grade_section: Short | None = None


class AcademicData(_Section):
    grade: Grade
    track: CatalogCode
    program: CatalogCode | None = None

    _blank = field_validator("program", mode="before")(_blank_to_none)


class HealthData(_Section):
    conditions: Long | None = None
    medications: Long | None = None
    support_needs: Long | None = None


class ParentData(_Section):
    full_name: Short | None = None
    dui: Short | None = None
    address: Medium | None = None
    phone: Short | None = None
    workplace: Short | None = None
    occupation: Short | None = None


class FamilyData(_Section):
    father: ParentData = Field(default_factory=ParentData)
    mother: ParentData = Field(default_factory=ParentData)
    lives_with: Literal["both", "father", "mother", "other"] | None = None
    lives_with_other: Short | None = None
    economic_dependent_of: Short | None = None
    household_members: int | None = Field(default=None, ge=1, le=50)
    student_works: bool | None = None
    student_has_children: bool | None = None


class GuardianData(_Section):
    who: Literal["father", "mother", "other"]
    full_name: Required
    dui: Short | None = None
    relationship: Short | None = None
    address: Medium | None = None
    phone: Required
    whatsapp: bool | None = None
    alt_phone: Short | None = None
    email: Email | None = None
    work_and_occupation: Medium | None = None

    _blank = field_validator("email", mode="before")(_blank_to_none)


class AuthorizedPerson(_Section):
    full_name: Required
    relationship: Short | None = None
    dui: Short | None = None


class EmergencyData(_Section):
    contact_name: Short | None = None
    relationship: Short | None = None
    phone: Short | None = None
    authorized_pickups: list[AuthorizedPerson] = Field(default_factory=list, max_length=4)


class DeclarationData(_Section):
    accepted: Literal[True] = Field(
        description="Declaración de la sección 08: los datos son correctos."
    )
    guardian_signature_name: Required
    student_signature_name: Short | None = None


class AdmissionForm(_Section):
    entry_type: EntryType
    student: StudentData
    residence: ResidenceData = Field(default_factory=ResidenceData)
    academic: AcademicData
    health: HealthData = Field(default_factory=HealthData)
    family: FamilyData = Field(default_factory=FamilyData)
    guardian: GuardianData
    emergency: EmergencyData = Field(default_factory=EmergencyData)
    declaration: DeclarationData
    # "Nuevo ingreso — ¿Cómo conoció el colegio?": lo contesta la familia.
    how_heard: HowHeard | None = None


class SchoolUseData(_Section):
    """Sección 09: solo la llena el personal del colegio."""

    enrollment_date: date | None = None
    file_number: Short | None = None
    assigned_section: Short | None = None
    shift: Short | None = None
    documentation: Literal["complete", "pending"] | None = None
    pending_documents: Long | None = None
    documents_due_date: date | None = None


# ---- Enlaces públicos ----


class AdmissionLinkCreate(BaseModel):
    label: Annotated[str, Field(min_length=1, max_length=120)]
    school_year: int = Field(ge=2000, le=2100)
    expires_at: datetime | None = None
    # Plan cuya cuota de matrícula verá la familia; None = el plan por defecto.
    payment_plan_id: uuid.UUID | None = None


class AdmissionLinkOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    token: str
    label: str
    school_year: int
    expires_at: datetime | None
    status: Literal["active", "revoked"]
    created_at: datetime
    submissions: int = 0
    payment_plan_id: uuid.UUID | None = None
    payment_plan_name: str | None = None
    enrollment_fee: Decimal | None = None


# ---- Catálogo de bachilleratos ----

CatalogName = Annotated[str, Field(min_length=1, max_length=120)]
OptionLabel = Annotated[str, Field(min_length=1, max_length=40)]


class CatalogProgramOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    code: str
    name: str
    sort_order: int
    active: bool


class CatalogTrackOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    code: str
    name: str
    option_label: str | None
    sort_order: int
    active: bool
    programs: list[CatalogProgramOut]


class CatalogTrackCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: CatalogName
    # None: el tipo se elige solo. Con texto ("Diplomado", "Especialidad"): exige
    # elegir una de sus opciones.
    option_label: OptionLabel | None = None

    _blank = field_validator("option_label", mode="before")(_blank_to_none)


class CatalogTrackUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: CatalogName | None = None
    option_label: OptionLabel | None = None
    # Distingue "no enviar" de "quitar las opciones": solo con este flag en true
    # se borra option_label.
    clear_option_label: bool = False
    active: bool | None = None
    sort_order: int | None = Field(default=None, ge=0, le=10_000)

    _blank = field_validator("option_label", mode="before")(_blank_to_none)


class CatalogProgramCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: CatalogName


class CatalogProgramUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: CatalogName | None = None
    active: bool | None = None
    sort_order: int | None = Field(default=None, ge=0, le=10_000)


class PublicCatalogProgram(BaseModel):
    code: str
    name: str


class PublicCatalogTrack(BaseModel):
    code: str
    name: str
    option_label: str | None
    programs: list[PublicCatalogProgram]


class PublicAdmissionLinkOut(BaseModel):
    """Lo mínimo que necesita la página pública: sin ids internos. `catalog` trae
    solo los bachilleratos y opciones activos, en orden."""

    school_name: str
    school_year: int
    catalog: list[PublicCatalogTrack]
    # Cuota de matrícula (primera cuota del plan de pagos) que la familia debe
    # cancelar para que se apruebe la solicitud. None si el año no tiene plan.
    enrollment_fee: Decimal | None = None


class PublicAdmissionCreated(BaseModel):
    folio: int
    school_year: int


# ---- Inscripción y pago de la matrícula ----


class MatriculaPayment(BaseModel):
    """Cobro de la cuota de matrícula, con las mismas reglas que Contabilidad:
    en efectivo, con cuánto pagó (para el vuelto); con tarjeta, la autorización."""

    model_config = ConfigDict(str_strip_whitespace=True)

    method: Literal["cash", "card"]
    amount_tendered: Decimal | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)
    authorization_number: Annotated[str, Field(max_length=60)] | None = None
    paid_at: date | None = None

    _blank = field_validator("authorization_number", mode="before")(_blank_to_none)


class AdmissionEnrollment(BaseModel):
    """Obligatorio para aprobar: sección del año donde queda inscrito, plan de
    pagos que se le asigna y el cobro de su primera cuota (la matrícula)."""

    section_id: uuid.UUID
    payment_plan_id: uuid.UUID
    payment: MatriculaPayment


class EnrollmentSectionOption(BaseModel):
    id: uuid.UUID
    name: str
    grade_level_name: str | None


class EnrollmentPlanOption(BaseModel):
    id: uuid.UUID
    name: str
    total_amount: Decimal
    installments: int
    enrollment_fee: Decimal
    enrollment_due_date: date


class EnrollmentOptionsOut(BaseModel):
    """Lo que se elige al aprobar: el año académico que corresponde al año
    lectivo de la ficha, sus secciones y sus planes de pago activos."""

    school_year: int
    academic_year_id: uuid.UUID | None
    academic_year_label: str | None
    year_open: bool
    sections: list[EnrollmentSectionOption]
    plans: list[EnrollmentPlanOption]
    default_plan_id: uuid.UUID | None


# ---- Solicitudes ----


class InternalAdmissionCreate(BaseModel):
    school_year: int = Field(ge=2000, le=2100)
    form: AdmissionForm
    school_use: SchoolUseData = Field(default_factory=SchoolUseData)
    enrollment: AdmissionEnrollment


class AdmissionUpdate(BaseModel):
    form: AdmissionForm | None = None
    school_use: SchoolUseData | None = None


class AdmissionApprove(BaseModel):
    school_use: SchoolUseData | None = None
    notes: Annotated[str, Field(max_length=2000)] | None = None
    enrollment: AdmissionEnrollment


class AdmissionPreview(BaseModel):
    """Lo que el revisor tiene en pantalla, aunque no lo haya guardado."""

    form: AdmissionForm | None = None
    school_use: SchoolUseData | None = None


class PreviewStudent(BaseModel):
    action: Literal["create", "link"]
    id: uuid.UUID | None
    student_number: str
    full_name: str
    birth_date: date | None
    track_name: str | None
    option_label: str | None
    program_name: str | None
    # Sección donde ya está inscrito en ese año (alumno existente), si la hay:
    # aprobar solo puede usar esa misma sección.
    current_section_id: uuid.UUID | None = None
    current_section: str | None = None


class PreviewGuardian(BaseModel):
    action: Literal["create", "reuse"]
    id: uuid.UUID | None
    full_name: str
    phone: str | None
    national_id: str | None
    email: str | None
    relationship: str
    # Datos que se completarán en un tutor existente (solo los que tenía vacíos).
    fills: list[str]
    link_exists: bool


class AdmissionPreviewOut(BaseModel):
    student: PreviewStudent
    guardian: PreviewGuardian | None
    blocking_error: str | None


class RecordStudent(BaseModel):
    id: uuid.UUID
    created: bool
    student_number: str
    full_name: str
    birth_date: date | None
    track_name: str | None
    option_label: str | None
    program_name: str | None


class RecordGuardian(BaseModel):
    id: uuid.UUID
    created: bool
    full_name: str
    phone: str | None
    national_id: str | None
    email: str | None
    relationship: str | None


class RecordPayment(BaseModel):
    method: Literal["cash", "card"]
    amount_total: Decimal
    amount_tendered: Decimal | None
    change_given: Decimal | None
    authorization_number: str | None
    paid_at: date


class RecordEnrollment(BaseModel):
    academic_year_label: str | None
    section_name: str | None
    grade_level_name: str | None
    plan_name: str | None
    enrollment_fee: Decimal | None
    enrollment_due_date: date | None
    payment: RecordPayment | None


class AdmissionRecords(BaseModel):
    student: RecordStudent | None
    guardian: RecordGuardian | None
    enrollment: RecordEnrollment | None = None


class AdmissionReject(BaseModel):
    notes: Annotated[str, Field(min_length=1, max_length=2000)]


class AdmissionSummaryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    school_year: int
    folio: int
    source: ApplicationSource
    status: ApplicationStatus
    student_first_names: str
    student_last_names: str
    entry_type: EntryType
    grade: Grade
    track: str
    program: str | None
    guardian_name: str
    guardian_phone: str
    created_at: datetime
    reviewed_at: datetime | None


class AdmissionOut(AdmissionSummaryOut):
    form: AdmissionForm
    school_use: SchoolUseData
    link_label: str | None = None
    created_by_name: str | None = None
    reviewed_by_name: str | None = None
    review_notes: str | None
    student_profile_id: uuid.UUID | None = None
    guardian_profile_id: uuid.UUID | None = None
    records: AdmissionRecords | None = None
