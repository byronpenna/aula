"""Catálogo configurable de bachilleratos para la matrícula.

Cada colegio define sus tipos de bachillerato (`AdmissionTrack`) y, dentro de los
que lo piden, sus opciones (`AdmissionProgram`: diplomados o especialidades). Los
códigos son estables porque las solicitudes los guardan; nombres, orden y estado
se pueden cambiar. Nada se borra: se desactiva, para que las fichas viejas sigan
mostrando lo que eligió la familia.
"""

from __future__ import annotations

import re
import unicodedata
import uuid
from types import SimpleNamespace

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.deps import CurrentMembership
from app.core.errors import ConflictError, NotFoundError, UnprocessableError
from app.modules.admissions.models import AdmissionProgram, AdmissionTrack
from app.modules.admissions.schemas import (
    AcademicData,
    CatalogProgramCreate,
    CatalogProgramUpdate,
    CatalogTrackCreate,
    CatalogTrackUpdate,
)
from app.modules.identity.service import record_audit_event

# Catálogo inicial de cada colegio: el del formulario "Matrícula 2027 - CCFL", con
# los nombres y el orden de la migración 7c3f1a9e5b24. Los códigos de las opciones
# son los que ya usaban las solicitudes.
DEFAULT_CATALOG: list[dict] = [
    {"code": "general", "name": "Bachillerato General", "option_label": None, "programs": []},
    {
        "code": "general_diploma",
        "name": "Bachillerato General con Diplomado",
        "option_label": "Diplomado",
        "programs": [
            ("general_graphic_design", "Diseño Gráfico y Marketing Digital"),
            ("general_communications", "Comunicaciones, Redes Sociales y Contenido Audiovisual"),
            ("general_tourism", "Gestión Turística y Gastronomía"),
            ("general_software", "Desarrollo de Software"),
            ("general_power_bi", "Power BI y Análisis de Datos"),
            ("general_applied_math", "Matemáticas Aplicadas a la Ingeniería"),
            ("general_languages", "Idiomas"),
        ],
    },
    {
        "code": "technical",
        "name": "Bachillerato Técnico Vocacional",
        "option_label": "Especialidad",
        "programs": [
            ("technical_autotronics", "Autotrónica"),
            ("technical_health", "Salud y Bienestar Social"),
            ("technical_agroindustrial", "Procesos Agroindustriales"),
            ("technical_management", "Gestión Organizacional"),
        ],
    },
]


def ensure_catalog(db: Session, school_id: uuid.UUID) -> None:
    """Siembra el catálogo inicial si el colegio todavía no tiene ninguno (colegios
    creados después de la migración). Si dos requests lo intentan a la vez, la
    restricción única deja pasar solo una y la otra sigue sin error."""
    exists = db.scalar(
        select(AdmissionTrack.id).where(AdmissionTrack.school_id == school_id).limit(1)
    )
    if exists is not None:
        return
    savepoint = db.begin_nested()
    try:
        for track_order, spec in enumerate(DEFAULT_CATALOG, start=1):
            track = AdmissionTrack(
                school_id=school_id,
                code=spec["code"],
                name=spec["name"],
                option_label=spec["option_label"],
                sort_order=track_order * 10,
                active=True,
            )
            db.add(track)
            db.flush()
            for program_order, (code, name) in enumerate(spec["programs"], start=1):
                db.add(
                    AdmissionProgram(
                        school_id=school_id,
                        track_id=track.id,
                        code=code,
                        name=name,
                        sort_order=program_order * 10,
                        active=True,
                    )
                )
        db.flush()
        savepoint.commit()
    except IntegrityError:
        savepoint.rollback()


def _load(db: Session, school_id: uuid.UUID) -> list[tuple[AdmissionTrack, list[AdmissionProgram]]]:
    ensure_catalog(db, school_id)
    tracks = db.scalars(
        select(AdmissionTrack)
        .where(AdmissionTrack.school_id == school_id)
        .order_by(AdmissionTrack.sort_order, AdmissionTrack.name)
    ).all()
    programs = db.scalars(
        select(AdmissionProgram)
        .where(AdmissionProgram.school_id == school_id)
        .order_by(AdmissionProgram.sort_order, AdmissionProgram.name)
    ).all()
    by_track: dict[uuid.UUID, list[AdmissionProgram]] = {}
    for program in programs:
        by_track.setdefault(program.track_id, []).append(program)
    return [(track, by_track.get(track.id, [])) for track in tracks]


def get_catalog(db: Session, school_id: uuid.UUID) -> list[dict]:
    """Catálogo completo, activos e inactivos (pantalla de configuración y fichas)."""
    result = [_track_out(track, programs) for track, programs in _load(db, school_id)]
    db.commit()
    return result


def get_public_catalog(db: Session, school_id: uuid.UUID) -> list[dict]:
    """Solo lo que una familia puede elegir hoy. Un tipo que exige opción pero no
    tiene ninguna activa no se muestra: no habría forma de completarlo."""
    result = []
    for track, programs in _load(db, school_id):
        if not track.active:
            continue
        active_programs = [p for p in programs if p.active]
        if track.option_label and not active_programs:
            continue
        result.append(
            {
                "code": track.code,
                "name": track.name,
                "option_label": track.option_label,
                "programs": [{"code": p.code, "name": p.name} for p in active_programs]
                if track.option_label
                else [],
            }
        )
    db.commit()
    return result


def validate_academic(
    db: Session,
    school_id: uuid.UUID,
    academic: AcademicData,
    *,
    previous_track: str | None = None,
    previous_program: str | None = None,
) -> None:
    """Comprueba que el bachillerato y la opción existan en el catálogo del colegio
    y estén activos. Al corregir una ficha se acepta conservar una opción que se
    desactivó después de que la familia la eligió."""
    catalog = _load(db, school_id)
    match = next(((t, ps) for t, ps in catalog if t.code == academic.track), None)
    if match is None:
        raise UnprocessableError("El tipo de bachillerato seleccionado no existe.")
    track, programs = match
    keeps_track = academic.track == previous_track
    if not track.active and not keeps_track:
        raise UnprocessableError("El tipo de bachillerato seleccionado ya no está disponible.")

    if not track.option_label:
        if academic.program is not None and not (
            keeps_track and academic.program == previous_program
        ):
            raise UnprocessableError(f"{track.name} no lleva una opción adicional.")
        return

    if academic.program is None:
        raise UnprocessableError(
            f"Seleccione {track.option_label.lower()} para {track.name}."
        )
    program = next((p for p in programs if p.code == academic.program), None)
    if program is None:
        raise UnprocessableError(
            f"La opción seleccionada no pertenece a {track.name}."
        )
    if not program.active and not (keeps_track and academic.program == previous_program):
        raise UnprocessableError("La opción seleccionada ya no está disponible.")


def validate_student_choice(
    db: Session,
    school_id: uuid.UUID,
    track: str | None,
    program: str | None,
    *,
    previous_track: str | None = None,
    previous_program: str | None = None,
) -> None:
    """Misma regla que `validate_academic`, para el bachillerato que se asigna a un
    alumno desde Administración > Alumnos. Sin tipo de bachillerato no se admite
    una opción suelta."""
    if track is None:
        if program is not None:
            raise UnprocessableError("Seleccione primero el tipo de bachillerato.")
        return
    validate_academic(
        db,
        school_id,
        SimpleNamespace(track=track, program=program),
        previous_track=previous_track,
        previous_program=previous_program,
    )


def names_by_code(
    db: Session, school_id: uuid.UUID
) -> tuple[dict[str, tuple[str, str | None]], dict[str, str]]:
    """({código de tipo: (nombre, option_label)}, {código de opción: nombre}) del
    catálogo del colegio, incluido lo desactivado: lo usa la lista de alumnos para
    mostrar el bachillerato sin depender de si la opción sigue vigente."""
    tracks: dict[str, tuple[str, str | None]] = {}
    programs: dict[str, str] = {}
    for track, track_programs in _load(db, school_id):
        tracks[track.code] = (track.name, track.option_label)
        for program in track_programs:
            programs[program.code] = program.name
    return tracks, programs


# ---- Configuración (Administración > Matrícula > Bachilleratos) ----


def create_track(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    payload: CatalogTrackCreate,
    request_id: str | None,
) -> list[dict]:
    ensure_catalog(db, current.school_id)
    track = AdmissionTrack(
        school_id=current.school_id,
        code=_unique_code(db, AdmissionTrack, current.school_id, payload.name),
        name=payload.name,
        option_label=payload.option_label,
        sort_order=_next_order(db, AdmissionTrack, AdmissionTrack.school_id == current.school_id),
        active=True,
    )
    db.add(track)
    db.flush()
    _audit(db, current, user_id, "admission_track.create", "admission_track", track.id,
           {"code": track.code, "name": track.name}, request_id)
    db.commit()
    return get_catalog(db, current.school_id)


def update_track(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    track_id: uuid.UUID,
    payload: CatalogTrackUpdate,
    request_id: str | None,
) -> list[dict]:
    track = db.get(AdmissionTrack, track_id)
    if track is None or track.school_id != current.school_id:
        raise NotFoundError("El tipo de bachillerato no existe.")
    changes = payload.model_dump(exclude_unset=True)
    if payload.name is not None:
        track.name = payload.name
    if payload.clear_option_label:
        track.option_label = None
    elif payload.option_label is not None:
        track.option_label = payload.option_label
    if payload.active is not None:
        track.active = payload.active
    if payload.sort_order is not None:
        track.sort_order = payload.sort_order
    _audit(db, current, user_id, "admission_track.update", "admission_track", track.id,
           changes, request_id)
    db.commit()
    return get_catalog(db, current.school_id)


def create_program(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    track_id: uuid.UUID,
    payload: CatalogProgramCreate,
    request_id: str | None,
) -> list[dict]:
    track = db.get(AdmissionTrack, track_id)
    if track is None or track.school_id != current.school_id:
        raise NotFoundError("El tipo de bachillerato no existe.")
    if not track.option_label:
        raise ConflictError(
            f"{track.name} no tiene opciones. Indique cómo se llaman (p. ej. «Diplomado») "
            "antes de agregarlas."
        )
    program = AdmissionProgram(
        school_id=current.school_id,
        track_id=track.id,
        code=_unique_code(
            db, AdmissionProgram, current.school_id, f"{track.code} {payload.name}"
        ),
        name=payload.name,
        sort_order=_next_order(db, AdmissionProgram, AdmissionProgram.track_id == track.id),
        active=True,
    )
    db.add(program)
    db.flush()
    _audit(db, current, user_id, "admission_program.create", "admission_program", program.id,
           {"code": program.code, "name": program.name, "track": track.code}, request_id)
    db.commit()
    return get_catalog(db, current.school_id)


def update_program(
    db: Session,
    current: CurrentMembership,
    user_id: uuid.UUID,
    program_id: uuid.UUID,
    payload: CatalogProgramUpdate,
    request_id: str | None,
) -> list[dict]:
    program = db.get(AdmissionProgram, program_id)
    if program is None or program.school_id != current.school_id:
        raise NotFoundError("La opción no existe.")
    changes = payload.model_dump(exclude_unset=True)
    if payload.name is not None:
        program.name = payload.name
    if payload.active is not None:
        program.active = payload.active
    if payload.sort_order is not None:
        program.sort_order = payload.sort_order
    _audit(db, current, user_id, "admission_program.update", "admission_program", program.id,
           changes, request_id)
    db.commit()
    return get_catalog(db, current.school_id)


# ---- Internos ----


def _track_out(track: AdmissionTrack, programs: list[AdmissionProgram]) -> dict:
    return {
        "id": track.id,
        "code": track.code,
        "name": track.name,
        "option_label": track.option_label,
        "sort_order": track.sort_order,
        "active": track.active,
        "programs": [
            {
                "id": p.id,
                "code": p.code,
                "name": p.name,
                "sort_order": p.sort_order,
                "active": p.active,
            }
            for p in programs
        ],
    }


def _slug(text: str) -> str:
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "_", plain.lower()).strip("_")
    return (slug or "opcion")[:50].rstrip("_")


def _unique_code(db: Session, model, school_id: uuid.UUID, name: str) -> str:
    base = _slug(name)
    taken = set(
        db.scalars(
            select(model.code).where(model.school_id == school_id, model.code.like(f"{base}%"))
        ).all()
    )
    if base not in taken:
        return base
    n = 2
    while f"{base}_{n}" in taken:
        n += 1
    return f"{base}_{n}"


def _next_order(db: Session, model, condition) -> int:
    current_max = db.scalar(select(func.max(model.sort_order)).where(condition))
    return (current_max or 0) + 10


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
