from __future__ import annotations

import secrets
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.errors import ConflictError, NotFoundError
from app.modules.admissions import catalog
from app.modules.admissions.models import AdmissionApplication, AdmissionLink
from app.modules.admissions.schemas import (
    AdmissionApprove,
    AdmissionForm,
    AdmissionLinkCreate,
    AdmissionReject,
    AdmissionUpdate,
    InternalAdmissionCreate,
    SchoolUseData,
)
from app.modules.identity.models import School, User
from app.modules.identity.service import record_audit_event

# ---- Enlaces públicos ----


def list_links(db: Session, current: CurrentMembership) -> list[dict]:
    counts = dict(
        db.execute(
            select(AdmissionApplication.link_id, func.count())
            .where(
                AdmissionApplication.school_id == current.school_id,
                AdmissionApplication.link_id.is_not(None),
            )
            .group_by(AdmissionApplication.link_id)
        ).all()
    )
    links = db.scalars(
        select(AdmissionLink)
        .where(AdmissionLink.school_id == current.school_id)
        .order_by(AdmissionLink.created_at.desc())
    ).all()
    return [_link_out(link, counts.get(link.id, 0)) for link in links]


def create_link(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    payload: AdmissionLinkCreate,
    request_id: str | None,
) -> dict:
    link = AdmissionLink(
        school_id=current.school_id,
        token=secrets.token_urlsafe(24),
        label=payload.label.strip(),
        school_year=payload.school_year,
        expires_at=payload.expires_at,
        status="active",
        created_by_user_id=user_id,
    )
    db.add(link)
    db.flush()
    _audit(db, current, user_id, "admission_link.create", "admission_link", link.id, {
        "label": link.label, "school_year": link.school_year,
    }, request_id)
    db.commit()
    return _link_out(link, 0)


def revoke_link(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    link_id: uuid.UUID,
    request_id: str | None,
) -> dict:
    link = db.get(AdmissionLink, link_id)
    if link is None or link.school_id != current.school_id:
        raise NotFoundError("El enlace indicado no existe.")
    link.status = "revoked"
    _audit(db, current, user_id, "admission_link.revoke", "admission_link", link.id, {}, request_id)
    db.commit()
    count = db.scalar(
        select(func.count()).where(AdmissionApplication.link_id == link.id)
    )
    return _link_out(link, count or 0)


def _link_out(link: AdmissionLink, submissions: int) -> dict:
    return {
        "id": link.id,
        "token": link.token,
        "label": link.label,
        "school_year": link.school_year,
        "expires_at": link.expires_at,
        "status": link.status,
        "created_at": link.created_at,
        "submissions": submissions,
    }


def _usable_link(db: Session, token: str) -> AdmissionLink:
    """Mismo 404 para token inexistente, revocado o vencido: no se distingue cuál
    para no confirmar que un token adivinado existió alguna vez."""
    link = db.scalar(select(AdmissionLink).where(AdmissionLink.token == token))
    if (
        link is None
        or link.status != "active"
        or (link.expires_at is not None and link.expires_at <= datetime.now(UTC))
    ):
        raise NotFoundError("Este enlace de matrícula no existe o ya no está disponible.")
    return link


def get_public_link(db: Session, token: str) -> dict:
    link = _usable_link(db, token)
    school = db.get(School, link.school_id)
    return {
        "school_name": school.name if school else "",
        "school_year": link.school_year,
        "catalog": catalog.get_public_catalog(db, link.school_id),
    }


def submit_public(db: Session, token: str, form: AdmissionForm) -> dict:
    link = _usable_link(db, token)
    catalog.validate_academic(db, link.school_id, form.academic)
    application = _create_application(
        db,
        school_id=link.school_id,
        school_year=link.school_year,
        source="public",
        status="pending_review",
        form=form,
        school_use=SchoolUseData(),
        link_id=link.id,
        created_by_user_id=None,
    )
    record_audit_event(
        db,
        school_id=link.school_id,
        actor_id=None,
        action="admission.submit_public",
        target_type="admission_application",
        target_id=str(application.id),
        changes={"link_id": str(link.id), "folio": application.folio},
    )
    db.commit()
    return {"folio": application.folio, "school_year": application.school_year}


# ---- Solicitudes ----


def create_internal(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    payload: InternalAdmissionCreate,
    request_id: str | None,
) -> AdmissionApplication:
    """La matrícula interna la llena el personal con acceso al aula: los datos ya se
    verificaron en persona, así que queda aprobada al guardarse."""
    catalog.validate_academic(db, current.school_id, payload.form.academic)
    now = datetime.now(UTC)
    application = _create_application(
        db,
        school_id=current.school_id,
        school_year=payload.school_year,
        source="internal",
        status="approved",
        form=payload.form,
        school_use=payload.school_use,
        link_id=None,
        created_by_user_id=user_id,
        reviewed_by_user_id=user_id,
        reviewed_at=now,
    )
    _audit(db, current, user_id, "admission.create_internal", "admission_application",
           application.id, {"folio": application.folio}, request_id)
    db.commit()
    return application


def list_applications(
    db: Session,
    current: CurrentMembership,
    *,
    status: str | None,
    school_year: int | None,
    q: str | None,
) -> list[AdmissionApplication]:
    stmt = select(AdmissionApplication).where(
        AdmissionApplication.school_id == current.school_id
    )
    if status:
        stmt = stmt.where(AdmissionApplication.status == status)
    if school_year:
        stmt = stmt.where(AdmissionApplication.school_year == school_year)
    if q and q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(
            (AdmissionApplication.student_first_names.ilike(term))
            | (AdmissionApplication.student_last_names.ilike(term))
            | (AdmissionApplication.guardian_name.ilike(term))
        )
    stmt = stmt.order_by(AdmissionApplication.created_at.desc()).limit(500)
    return list(db.scalars(stmt).all())


def get_application(db: Session, current: CurrentMembership, application_id: uuid.UUID) -> dict:
    return _detail(db, _require(db, current, application_id))


def update_application(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    application_id: uuid.UUID,
    payload: AdmissionUpdate,
    request_id: str | None,
) -> dict:
    application = _require(db, current, application_id)
    if application.status == "rejected":
        raise ConflictError("La solicitud fue rechazada; ya no se puede editar.")
    changed: list[str] = []
    if payload.form is not None:
        catalog.validate_academic(
            db,
            current.school_id,
            payload.form.academic,
            previous_track=application.track,
            previous_program=application.program,
        )
        _apply_form(application, payload.form)
        changed.append("form")
    if payload.school_use is not None:
        application.school_use = payload.school_use.model_dump(mode="json")
        changed.append("school_use")
    _audit(db, current, user_id, "admission.update", "admission_application", application.id,
           {"fields": changed}, request_id)
    db.commit()
    return _detail(db, application)


def approve(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    application_id: uuid.UUID,
    payload: AdmissionApprove,
    request_id: str | None,
) -> dict:
    application = _require(db, current, application_id)
    if application.status != "pending_review":
        raise ConflictError("Solo se puede aprobar una solicitud pendiente de revisión.")
    if payload.school_use is not None:
        application.school_use = payload.school_use.model_dump(mode="json")
    application.status = "approved"
    application.reviewed_by_user_id = user_id
    application.reviewed_at = datetime.now(UTC)
    application.review_notes = (payload.notes or "").strip() or None
    _audit(db, current, user_id, "admission.approve", "admission_application", application.id,
           {"folio": application.folio}, request_id)
    db.commit()
    return _detail(db, application)


def reject(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    application_id: uuid.UUID,
    payload: AdmissionReject,
    request_id: str | None,
) -> dict:
    application = _require(db, current, application_id)
    if application.status != "pending_review":
        raise ConflictError("Solo se puede rechazar una solicitud pendiente de revisión.")
    application.status = "rejected"
    application.reviewed_by_user_id = user_id
    application.reviewed_at = datetime.now(UTC)
    application.review_notes = payload.notes.strip()
    _audit(db, current, user_id, "admission.reject", "admission_application", application.id,
           {"folio": application.folio}, request_id)
    db.commit()
    return _detail(db, application)


# ---- Internos ----


def _require(
    db: Session, current: CurrentMembership, application_id: uuid.UUID
) -> AdmissionApplication:
    application = db.get(AdmissionApplication, application_id)
    if application is None or application.school_id != current.school_id:
        raise NotFoundError("La solicitud de matrícula no existe.")
    return application


def _apply_form(application: AdmissionApplication, form: AdmissionForm) -> None:
    application.form = form.model_dump(mode="json")
    application.student_first_names = form.student.first_names
    application.student_last_names = form.student.last_names
    application.entry_type = form.entry_type
    application.grade = form.academic.grade
    application.track = form.academic.track
    application.program = form.academic.program
    application.guardian_name = form.guardian.full_name
    application.guardian_phone = form.guardian.phone


def _next_folio(db: Session, school_id: uuid.UUID, school_year: int) -> int:
    current_max = db.scalar(
        select(func.max(AdmissionApplication.folio)).where(
            AdmissionApplication.school_id == school_id,
            AdmissionApplication.school_year == school_year,
        )
    )
    return (current_max or 0) + 1


def _create_application(
    db: Session,
    *,
    school_id: uuid.UUID,
    school_year: int,
    source: str,
    status: str,
    form: AdmissionForm,
    school_use: SchoolUseData,
    link_id: uuid.UUID | None,
    created_by_user_id: uuid.UUID | None,
    reviewed_by_user_id: uuid.UUID | None = None,
    reviewed_at: datetime | None = None,
) -> AdmissionApplication:
    # El folio se calcula como máximo + 1; si dos envíos chocan, la restricción
    # única (colegio, año, folio) lo detecta y se reintenta con el siguiente.
    for _ in range(5):
        application = AdmissionApplication(
            school_id=school_id,
            school_year=school_year,
            folio=_next_folio(db, school_id, school_year),
            source=source,
            status=status,
            link_id=link_id,
            school_use=school_use.model_dump(mode="json"),
            created_by_user_id=created_by_user_id,
            reviewed_by_user_id=reviewed_by_user_id,
            reviewed_at=reviewed_at,
        )
        _apply_form(application, form)
        savepoint = db.begin_nested()
        db.add(application)
        try:
            savepoint.commit()
            return application
        except IntegrityError:
            savepoint.rollback()
    raise ConflictError("No se pudo asignar un número de ficha; intenta de nuevo.")


def _detail(db: Session, application: AdmissionApplication) -> dict:
    def name(user_id: uuid.UUID | None) -> str | None:
        if user_id is None:
            return None
        user = db.get(User, user_id)
        return user.display_name if user else None

    link = db.get(AdmissionLink, application.link_id) if application.link_id else None
    return {
        "id": application.id,
        "school_year": application.school_year,
        "folio": application.folio,
        "source": application.source,
        "status": application.status,
        "student_first_names": application.student_first_names,
        "student_last_names": application.student_last_names,
        "entry_type": application.entry_type,
        "grade": application.grade,
        "track": application.track,
        "program": application.program,
        "guardian_name": application.guardian_name,
        "guardian_phone": application.guardian_phone,
        "created_at": application.created_at,
        "reviewed_at": application.reviewed_at,
        "form": application.form,
        "school_use": application.school_use or {},
        "link_label": link.label if link else None,
        "created_by_name": name(application.created_by_user_id),
        "reviewed_by_name": name(application.reviewed_by_user_id),
        "review_notes": application.review_notes,
    }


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
