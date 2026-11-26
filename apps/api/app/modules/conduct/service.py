"""Conducta: catálogo de faltas y medidas por colegio, registro de faltas a
alumnos y acumulación automática (3 leves -> 1 media, 3 medias -> 1 grave).

Acceso:
- Registrar: `conduct:report`. Sin `conduct:manage` (docente) hace falta indicar
  un curso que administre y en el que el alumno esté matriculado.
- Catálogo, resolver, anular y listar todo el colegio: `conduct:manage`.
- Historial de un alumno: mismo guard que el resto de su ficha
  (`academics_service.require_student_access`): administración, docente que
  comparte curso, el propio alumno y su tutor vinculado. Alumno y tutor no ven
  los casos anulados.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.errors import ConflictError, NotFoundError, UnprocessableError
from app.core.permissions import CONDUCT_MANAGE
from app.modules.academics import repository as academics_repo
from app.modules.academics import service as academics_service
from app.modules.academics.models import AcademicYear, Course
from app.modules.conduct import catalog
from app.modules.conduct.models import ConductCode, ConductMeasure, ConductReport
from app.modules.identity import repository as identity_repo
from app.modules.identity.models import StudentProfile, User
from app.modules.identity.service import record_audit_event

PAGE_SIZE = 25
STAFF_ROLES = {"school_admin", "coordinator", "teacher"}


# --------------------------------------------------------------------------- catálogo


def ensure_default_catalog(db: Session, school_id: uuid.UUID) -> None:
    """Siembra el catálogo base en un colegio que todavía no lo tiene (colegios
    creados después de la migración). Idempotente: no toca filas existentes."""
    existing_codes = set(
        db.scalars(select(ConductCode.code).where(ConductCode.school_id == school_id))
    )
    existing_keys = set(
        db.scalars(
            select(ConductCode.system_key).where(
                ConductCode.school_id == school_id, ConductCode.system_key.is_not(None)
            )
        )
    )
    for order, (code, severity, title, description, key) in enumerate(catalog.DEFAULT_CODES):
        if code in existing_codes or (key and key in existing_keys):
            continue
        db.add(
            ConductCode(
                school_id=school_id,
                code=code,
                severity=severity,
                title=title,
                description=description,
                sort_order=order * 10,
                system_key=key,
            )
        )
    existing_measures = set(
        db.scalars(select(ConductMeasure.name).where(ConductMeasure.school_id == school_id))
    )
    for order, (name, description) in enumerate(catalog.DEFAULT_MEASURES):
        if name not in existing_measures:
            db.add(
                ConductMeasure(
                    school_id=school_id,
                    name=name,
                    description=description,
                    sort_order=order * 10,
                )
            )
    db.flush()


def _is_manager(current: CurrentMembership) -> bool:
    return CONDUCT_MANAGE in current.permission_codes


def list_codes(db: Session, current: CurrentMembership) -> list[ConductCode]:
    stmt = select(ConductCode).where(ConductCode.school_id == current.school_id)
    if not _is_manager(current):
        # Quien solo registra ve las faltas que puede aplicar: activas y no de sistema.
        stmt = stmt.where(ConductCode.status == "active", ConductCode.system_key.is_(None))
    return list(db.scalars(stmt.order_by(ConductCode.sort_order, ConductCode.code)))


def _get_code(db: Session, school_id: uuid.UUID, code_id: uuid.UUID) -> ConductCode:
    code = db.get(ConductCode, code_id)
    if code is None or code.school_id != school_id:
        raise NotFoundError("La falta indicada no existe en este colegio.")
    return code


def _ensure_unique_code(db, school_id, value: str, exclude_id: uuid.UUID | None = None):
    stmt = select(ConductCode.id).where(
        ConductCode.school_id == school_id, func.lower(ConductCode.code) == value.lower()
    )
    if exclude_id:
        stmt = stmt.where(ConductCode.id != exclude_id)
    if db.scalar(stmt):
        raise ConflictError(f"Ya existe una falta con el código {value}.")


def _next_order(db, model, school_id) -> int:
    current = db.scalar(select(func.max(model.sort_order)).where(model.school_id == school_id))
    return (current or 0) + 10


def create_code(db, current: CurrentMembership, user_id, payload, request_id) -> ConductCode:
    value = payload.code.strip().upper()
    _ensure_unique_code(db, current.school_id, value)
    code = ConductCode(
        school_id=current.school_id,
        code=value,
        severity=payload.severity,
        title=payload.title.strip(),
        description=(payload.description or "").strip() or None,
        sort_order=(
            payload.sort_order
            if payload.sort_order is not None
            else _next_order(db, ConductCode, current.school_id)
        ),
    )
    db.add(code)
    db.flush()
    _audit(
        db,
        current,
        user_id,
        "conduct.code_created",
        "conduct_code",
        code.id,
        {"code": code.code, "severity": code.severity},
        request_id,
    )
    db.commit()
    return code


def update_code(db, current, user_id, code_id, payload, request_id) -> ConductCode:
    code = _get_code(db, current.school_id, code_id)
    changes = payload.model_dump(exclude_unset=True)
    if code.system_key and {"code", "severity", "status"} & changes.keys():
        raise UnprocessableError(
            "Esta falta la genera la acumulación automática: solo se puede cambiar su "
            "nombre y descripción."
        )
    if "code" in changes and changes["code"] is not None:
        value = changes["code"].strip().upper()
        _ensure_unique_code(db, current.school_id, value, exclude_id=code.id)
        code.code = value
    if changes.get("severity") is not None:
        code.severity = changes["severity"]
    if changes.get("title") is not None:
        code.title = changes["title"].strip()
    if "description" in changes:
        code.description = (changes["description"] or "").strip() or None
    if changes.get("sort_order") is not None:
        code.sort_order = changes["sort_order"]
    if changes.get("status") is not None:
        code.status = changes["status"]
    db.flush()
    _audit(
        db,
        current,
        user_id,
        "conduct.code_updated",
        "conduct_code",
        code.id,
        {k: v for k, v in changes.items() if v is not None},
        request_id,
    )
    db.commit()
    return code


def list_measures(db: Session, current: CurrentMembership) -> list[ConductMeasure]:
    stmt = select(ConductMeasure).where(ConductMeasure.school_id == current.school_id)
    if not _is_manager(current):
        stmt = stmt.where(ConductMeasure.status == "active")
    return list(db.scalars(stmt.order_by(ConductMeasure.sort_order, ConductMeasure.name)))


def _get_measure(db, school_id, measure_id) -> ConductMeasure:
    measure = db.get(ConductMeasure, measure_id)
    if measure is None or measure.school_id != school_id:
        raise NotFoundError("La medida indicada no existe en este colegio.")
    return measure


def _ensure_unique_measure(db, school_id, name: str, exclude_id=None):
    stmt = select(ConductMeasure.id).where(
        ConductMeasure.school_id == school_id, func.lower(ConductMeasure.name) == name.lower()
    )
    if exclude_id:
        stmt = stmt.where(ConductMeasure.id != exclude_id)
    if db.scalar(stmt):
        raise ConflictError(f"Ya existe una medida llamada {name}.")


def create_measure(db, current, user_id, payload, request_id) -> ConductMeasure:
    name = payload.name.strip()
    _ensure_unique_measure(db, current.school_id, name)
    measure = ConductMeasure(
        school_id=current.school_id,
        name=name,
        description=(payload.description or "").strip() or None,
        sort_order=(
            payload.sort_order
            if payload.sort_order is not None
            else _next_order(db, ConductMeasure, current.school_id)
        ),
    )
    db.add(measure)
    db.flush()
    _audit(
        db,
        current,
        user_id,
        "conduct.measure_created",
        "conduct_measure",
        measure.id,
        {"name": name},
        request_id,
    )
    db.commit()
    return measure


def update_measure(db, current, user_id, measure_id, payload, request_id) -> ConductMeasure:
    measure = _get_measure(db, current.school_id, measure_id)
    changes = payload.model_dump(exclude_unset=True)
    if changes.get("name") is not None:
        name = changes["name"].strip()
        _ensure_unique_measure(db, current.school_id, name, exclude_id=measure.id)
        measure.name = name
    if "description" in changes:
        measure.description = (changes["description"] or "").strip() or None
    if changes.get("sort_order") is not None:
        measure.sort_order = changes["sort_order"]
    if changes.get("status") is not None:
        measure.status = changes["status"]
    db.flush()
    _audit(
        db,
        current,
        user_id,
        "conduct.measure_updated",
        "conduct_measure",
        measure.id,
        {k: v for k, v in changes.items() if v is not None},
        request_id,
    )
    db.commit()
    return measure


# --------------------------------------------------------------------------- casos


def _get_student(db, school_id, student_id) -> StudentProfile:
    student = db.get(StudentProfile, student_id)
    if student is None or student.school_id != school_id:
        raise NotFoundError("El alumno indicado no existe en este colegio.")
    return student


def _require_course(db, school_id, course_id) -> Course:
    course = academics_repo.get_course(db, school_id, course_id)
    if course is None:
        raise NotFoundError("El curso indicado no existe en este colegio.")
    return course


def _label(code: ConductCode) -> str:
    return f"{code.code} · {code.title}"


def create_report(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    student_id: uuid.UUID,
    payload,
    request_id: str | None,
) -> tuple[ConductReport, list[ConductReport]]:
    _get_student(db, current.school_id, student_id)
    code = _get_code(db, current.school_id, payload.code_id)
    if code.status != "active":
        raise UnprocessableError("La falta indicada está archivada.")
    if code.system_key:
        raise UnprocessableError("Esta falta solo se genera por acumulación automática.")
    if payload.occurred_on > date.today():
        raise UnprocessableError("La fecha de la falta no puede ser futura.")

    if payload.course_id is not None:
        course = _require_course(db, current.school_id, payload.course_id)
        academics_service.require_course_staff_access(db, current, user_id, course)
        if not academics_repo.is_student_enrolled_in_course(db, course.id, student_id):
            raise UnprocessableError("El alumno no está matriculado en ese curso.")
    elif not _is_manager(current):
        raise UnprocessableError("Indica el curso en el que ocurrió la falta.")

    report = ConductReport(
        school_id=current.school_id,
        student_id=student_id,
        code_id=code.id,
        course_id=payload.course_id,
        occurred_on=payload.occurred_on,
        severity=code.severity,
        code_label=_label(code),
        description=(payload.description or "").strip() or None,
        source="manual",
        status="open",
        reported_by_user_id=user_id,
    )
    db.add(report)
    db.flush()
    _audit(
        db,
        current,
        user_id,
        "conduct.reported",
        "conduct_report",
        report.id,
        {"student_id": str(student_id), "code": code.code, "severity": code.severity},
        request_id,
    )
    escalations = _apply_escalations(
        db, current, user_id, student_id, payload.occurred_on, request_id
    )
    db.commit()
    return report, escalations


def _year_window(db, school_id, on: date) -> tuple[date, date] | None:
    year = db.scalar(
        select(AcademicYear)
        .where(
            AcademicYear.school_id == school_id,
            AcademicYear.starts_on <= on,
            AcademicYear.ends_on >= on,
        )
        .order_by(AcademicYear.starts_on.desc())
        .limit(1)
    )
    return (year.starts_on, year.ends_on) if year else None


def _system_code(db, school_id, key: str) -> ConductCode:
    code = db.scalar(
        select(ConductCode).where(ConductCode.school_id == school_id, ConductCode.system_key == key)
    )
    if code is None:
        ensure_default_catalog(db, school_id)
        code = db.scalar(
            select(ConductCode).where(
                ConductCode.school_id == school_id, ConductCode.system_key == key
            )
        )
    assert code is not None
    return code


def _apply_escalations(db, current, user_id, student_id, on: date, request_id):
    """Agrupa de a tres las faltas leves (y luego medias) que todavía no se
    sumaron a otra acumulación, dentro del año lectivo de la fecha `on`. Cada
    grupo genera un caso automático de la gravedad siguiente; las medias
    generadas cuentan para la acumulación hacia grave."""
    window = _year_window(db, current.school_id, on)
    created: list[ConductReport] = []
    for source_severity in (catalog.MINOR, catalog.MODERATE):
        key, target_severity = catalog.ESCALATION_RULES[source_severity]
        stmt = select(ConductReport).where(
            ConductReport.school_id == current.school_id,
            ConductReport.student_id == student_id,
            ConductReport.severity == source_severity,
            ConductReport.status != "voided",
            ConductReport.escalated_into_id.is_(None),
        )
        if window:
            stmt = stmt.where(ConductReport.occurred_on.between(*window))
        pending = list(
            db.scalars(stmt.order_by(ConductReport.occurred_on, ConductReport.created_at))
        )
        while len(pending) >= catalog.ESCALATION_THRESHOLD:
            group = pending[: catalog.ESCALATION_THRESHOLD]
            pending = pending[catalog.ESCALATION_THRESHOLD :]
            code = _system_code(db, current.school_id, key)
            summary = ", ".join(
                f"{item.code_label.split(' · ')[0]} ({item.occurred_on:%d/%m/%Y})" for item in group
            )
            escalation = ConductReport(
                school_id=current.school_id,
                student_id=student_id,
                code_id=code.id,
                course_id=None,
                occurred_on=max(item.occurred_on for item in group),
                severity=target_severity,
                code_label=_label(code),
                description=f"Generada automáticamente por acumulación: {summary}.",
                source="automatic",
                status="open",
                reported_by_user_id=user_id,
            )
            db.add(escalation)
            db.flush()
            for item in group:
                item.escalated_into_id = escalation.id
            db.flush()
            _audit(
                db,
                current,
                user_id,
                "conduct.escalated",
                "conduct_report",
                escalation.id,
                {
                    "student_id": str(student_id),
                    "severity": target_severity,
                    "sources": [str(item.id) for item in group],
                },
                request_id,
            )
            created.append(escalation)
    return created


def _get_report(db, school_id, report_id) -> ConductReport:
    report = db.get(ConductReport, report_id)
    if report is None or report.school_id != school_id:
        raise NotFoundError("El caso indicado no existe en este colegio.")
    return report


def resolve_report(db, current, user_id, report_id, payload, request_id) -> ConductReport:
    report = _get_report(db, current.school_id, report_id)
    if report.status != "open":
        raise ConflictError("Solo se puede resolver un caso abierto.")
    measure = _get_measure(db, current.school_id, payload.measure_id)
    if measure.status != "active":
        raise UnprocessableError("La medida indicada está archivada.")
    report.status = "resolved"
    report.measure_id = measure.id
    report.resolution_notes = (payload.notes or "").strip() or None
    report.resolved_by_user_id = user_id
    report.resolved_at = datetime.now(UTC)
    db.flush()
    _audit(
        db,
        current,
        user_id,
        "conduct.resolved",
        "conduct_report",
        report.id,
        {"measure": measure.name},
        request_id,
    )
    db.commit()
    return report


def void_report(db, current, user_id, report_id, payload, request_id) -> ConductReport:
    """Anula un caso. Si la falta ya formaba parte de una acumulación, el caso
    acumulado también se anula y sus otras faltas vuelven a quedar disponibles
    para acumularse; luego se recalcula la acumulación del alumno. Anular
    directamente un caso automático no libera sus faltas de origen: es una
    decisión de no sancionar esa acumulación."""
    report = _get_report(db, current.school_id, report_id)
    if report.status == "voided":
        raise ConflictError("El caso ya está anulado.")
    _void(db, current, user_id, report, payload.reason.strip(), request_id)
    _apply_escalations(db, current, user_id, report.student_id, report.occurred_on, request_id)
    db.commit()
    return report


def _void(db, current, user_id, report: ConductReport, reason: str, request_id) -> None:
    report.status = "voided"
    report.void_reason = reason
    report.voided_by_user_id = user_id
    report.voided_at = datetime.now(UTC)
    db.flush()
    _audit(
        db,
        current,
        user_id,
        "conduct.voided",
        "conduct_report",
        report.id,
        {"reason": reason},
        request_id,
    )
    if report.escalated_into_id is None:
        return
    parent = db.get(ConductReport, report.escalated_into_id)
    if parent is None or parent.status == "voided":
        return
    for source in db.scalars(
        select(ConductReport).where(
            ConductReport.escalated_into_id == parent.id, ConductReport.status != "voided"
        )
    ):
        source.escalated_into_id = None
    _void(
        db,
        current,
        user_id,
        parent,
        "Anulada automáticamente: se anuló una de las faltas acumuladas.",
        request_id,
    )


# --------------------------------------------------------------------------- consultas


@dataclass
class ReportFilters:
    course_id: uuid.UUID | None = None
    student_id: uuid.UUID | None = None
    severity: str | None = None
    status: str | None = None
    from_date: date | None = None
    through_date: date | None = None


def student_conduct(db, current, user_id, student_id) -> tuple[dict, list[dict]]:
    academics_service.require_student_access(db, current, user_id, student_id)
    stmt = select(ConductReport).where(
        ConductReport.school_id == current.school_id, ConductReport.student_id == student_id
    )
    if not (STAFF_ROLES & current.role_codes):
        stmt = stmt.where(ConductReport.status != "voided")
    reports = list(
        db.scalars(stmt.order_by(ConductReport.occurred_on.desc(), ConductReport.created_at.desc()))
    )
    counts = {severity: 0 for severity in catalog.SEVERITIES}
    for report in reports:
        if report.status != "voided":
            counts[report.severity] += 1
    return counts, serialize(db, reports)


def my_conduct(db, current, user_id) -> tuple[dict, list[dict]]:
    """Faltas del propio alumno (rol student), sin necesitar su `student_id`."""
    profile = identity_repo.get_student_profile_by_user(db, current.school_id, user_id)
    if profile is None or "student" not in current.role_codes:
        raise NotFoundError("Tu cuenta no tiene una ficha de alumno en este colegio.")
    return student_conduct(db, current, user_id, profile.id)


def list_reports(db, current, user_id, filters: ReportFilters, page: int):
    if filters.course_id is not None:
        course = _require_course(db, current.school_id, filters.course_id)
        academics_service.require_course_staff_access(db, current, user_id, course)
    elif not _is_manager(current):
        raise UnprocessableError("Indica un curso para consultar sus casos de conducta.")

    stmt = select(ConductReport).where(ConductReport.school_id == current.school_id)
    if filters.course_id:
        stmt = stmt.where(ConductReport.course_id == filters.course_id)
    if filters.student_id:
        stmt = stmt.where(ConductReport.student_id == filters.student_id)
    if filters.severity:
        stmt = stmt.where(ConductReport.severity == filters.severity)
    if filters.status:
        stmt = stmt.where(ConductReport.status == filters.status)
    if filters.from_date:
        stmt = stmt.where(ConductReport.occurred_on >= filters.from_date)
    if filters.through_date:
        stmt = stmt.where(ConductReport.occurred_on <= filters.through_date)
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    reports = list(
        db.scalars(
            stmt.order_by(ConductReport.occurred_on.desc(), ConductReport.created_at.desc())
            .offset((page - 1) * PAGE_SIZE)
            .limit(PAGE_SIZE)
        )
    )
    return serialize(db, reports), total


def serialize(db: Session, reports: list[ConductReport]) -> list[dict]:
    """Agrega nombres (alumno, curso, quien registró, medida) en pocas consultas."""
    if not reports:
        return []
    student_ids = {r.student_id for r in reports}
    students = {
        profile.id: (
            " ".join(filter(None, [profile.first_name, profile.last_name])) or display_name
        )
        for profile, display_name in db.execute(
            select(StudentProfile, User.display_name)
            .outerjoin(User, User.id == StudentProfile.user_id)
            .where(StudentProfile.id.in_(student_ids))
        )
    }
    course_ids = {r.course_id for r in reports if r.course_id}
    courses = _names(db, select(Course.id, Course.name).where(Course.id.in_(course_ids)))
    user_ids = {r.reported_by_user_id for r in reports}
    users = _names(db, select(User.id, User.display_name).where(User.id.in_(user_ids)))
    measure_ids = {r.measure_id for r in reports if r.measure_id}
    measures = _names(
        db, select(ConductMeasure.id, ConductMeasure.name).where(ConductMeasure.id.in_(measure_ids))
    )
    return [
        {
            "id": r.id,
            "student_id": r.student_id,
            "student_name": students.get(r.student_id),
            "code_id": r.code_id,
            "code_label": r.code_label,
            "severity": r.severity,
            "course_id": r.course_id,
            "course_name": courses.get(r.course_id) if r.course_id else None,
            "occurred_on": r.occurred_on,
            "description": r.description,
            "source": r.source,
            "status": r.status,
            "reported_by_name": users.get(r.reported_by_user_id),
            "escalated_into_id": r.escalated_into_id,
            "measure_id": r.measure_id,
            "measure_name": measures.get(r.measure_id) if r.measure_id else None,
            "resolution_notes": r.resolution_notes,
            "resolved_at": r.resolved_at,
            "void_reason": r.void_reason,
            "voided_at": r.voided_at,
            "created_at": r.created_at,
        }
        for r in reports
    ]


def _names(db: Session, stmt) -> dict[uuid.UUID, str | None]:
    return {row[0]: row[1] for row in db.execute(stmt)}


def _audit(db, current, user_id, action, target_type, target_id, changes, request_id):
    record_audit_event(
        db,
        school_id=current.school_id,
        actor_id=user_id,
        action=action,
        target_type=target_type,
        target_id=str(target_id),
        changes=changes,
        request_id=request_id,
    )
