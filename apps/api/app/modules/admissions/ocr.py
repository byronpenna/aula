"""Lectura (OCR) de fichas de matrícula escaneadas o fotografiadas.

El personal sube las páginas de la ficha impresa "Solicitud de matrícula" llenada
a mano; Claude lee cada página (letra manuscrita y casillas marcadas) y devuelve
los datos con la forma de `AdmissionForm` / `SchoolUseData`. Nada se guarda: el
resultado solo precarga el formulario de "Nueva matrícula", donde el personal lo
revisa contra la imagen y lo corrige antes de guardar.

El modelo responde una lista plana `{campo, valor, dudoso}` (salida estructurada
con un esquema pequeño: el esquema anidado de toda la ficha excede el límite de
la gramática) y aquí se convierte cada valor a su tipo y se descarta lo inválido.

Una llamada por página: así cada respuesta cabe en el timeout de la Lambda
(25 s, API Gateway corta a los 30 s) y el navegador lee las páginas en paralelo.
Las imágenes no se guardan ni se registran en los logs.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from typing import Annotated, Literal

import anthropic
from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field, create_model
from sqlalchemy.orm import Session

from app.core.config import Settings, anthropic_api_key, get_settings
from app.core.deps import CurrentMembership, require_permission
from app.core.errors import ApiError
from app.core.permissions import ADMISSIONS_MANAGE
from app.db.session import get_db
from app.modules.admissions import catalog

router = APIRouter(prefix="/admissions", tags=["admissions"])
logger = logging.getLogger("aula.api.admissions.ocr")

TIMEOUT_SECONDS = 22.0
MAX_OUTPUT_TOKENS = 8000
# ~3,7 MB de imagen. El navegador las reduce a 1800 px antes de subirlas.
MAX_IMAGE_BASE64 = 5_000_000
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
TRUE = {"true", "si", "sí", "yes", "x"}
FALSE = {"false", "no"}


# --- Campos de la ficha ----------------------------------------------------


@dataclass(frozen=True)
class OcrField:
    path: str
    label: str
    kind: Literal["text", "date", "bool", "int", "enum", "catalog"] = "text"
    # Para "enum": valor que se devuelve → casilla impresa en la ficha.
    options: tuple[tuple[str, str], ...] = ()


def _parent(who: str, label: str) -> list[OcrField]:
    return [
        OcrField(f"family.{who}.full_name", f"{label}: nombre completo"),
        OcrField(f"family.{who}.dui", f"{label}: DUI"),
        OcrField(f"family.{who}.address", f"{label}: dirección de residencia"),
        OcrField(f"family.{who}.phone", f"{label}: celular"),
        OcrField(f"family.{who}.workplace", f"{label}: lugar de trabajo"),
        OcrField(f"family.{who}.occupation", f"{label}: profesión u oficio"),
    ]


def _pickup(n: int) -> list[OcrField]:
    base = f"emergency.authorized_pickups.{n}"
    return [
        OcrField(f"{base}.full_name", f"Persona autorizada {n + 1}: nombre completo"),
        OcrField(f"{base}.relationship", f"Persona autorizada {n + 1}: parentesco"),
        OcrField(f"{base}.dui", f"Persona autorizada {n + 1}: DUI"),
    ]


FIELDS: list[OcrField] = [
    OcrField(
        "entry_type",
        "Tipo de ingreso",
        "enum",
        (("new", "Nuevo ingreso"), ("returning", "Antiguo ingreso"), ("reentry", "Reingreso")),
    ),
    # 01
    OcrField("student.first_names", "Nombres según partida de nacimiento"),
    OcrField("student.last_names", "Apellidos según partida de nacimiento"),
    OcrField("student.nie", "NIE"),
    OcrField("student.dui", "DUI del estudiante"),
    OcrField("student.birth_date", "Fecha de nacimiento", "date"),
    OcrField("student.nationality", "Nacionalidad"),
    OcrField("student.sex", "Sexo", "enum", (("M", "Masculino"), ("F", "Femenino"))),
    OcrField("student.phone", "Celular del estudiante"),
    OcrField("student.email", "Correo electrónico del estudiante"),
    # 02
    OcrField("residence.address", "Dirección completa de residencia"),
    OcrField("residence.department", "Departamento"),
    OcrField("residence.municipality", "Municipio"),
    OcrField("residence.district", "Distrito"),
    OcrField("residence.zone", "Zona", "enum", (("urban", "Urbana"), ("rural", "Rural"))),
    OcrField(
        "residence.transport",
        "Transporte",
        "enum",
        (("own", "Propio"), ("public", "Público"), ("family", "Familiar"), ("other", "Otro")),
    ),
    OcrField("residence.transport_other", "Transporte: texto escrito junto a «Otro»"),
    OcrField("residence.previous_school", "Centro educativo de procedencia"),
    OcrField("residence.last_grade_passed", "Último grado aprobado y año"),
    OcrField(
        "residence.current_grade_section", "Estudiantes del colegio: grado y sección cursados"
    ),
    # 03
    OcrField(
        "academic.grade",
        "Grado solicitado",
        "enum",
        (("first", "Primer año"), ("second", "Segundo año"), ("third", "Tercer año")),
    ),
    OcrField("academic.track", "Bachillerato marcado: código del catálogo", "catalog"),
    OcrField(
        "academic.program", "Diplomado o especialidad marcado: código del catálogo", "catalog"
    ),
    # 04
    OcrField("health.conditions", "Enfermedades o alergias"),
    OcrField("health.medications", "Medicamentos prescritos de uso permanente"),
    OcrField("health.support_needs", "Discapacidad, apoyos o indicaciones"),
    # 05
    *_parent("father", "Padre"),
    *_parent("mother", "Madre"),
    OcrField(
        "family.lives_with",
        "Convive con",
        "enum",
        (("both", "Padre y madre"), ("father", "Padre"), ("mother", "Madre"), ("other", "Otros")),
    ),
    OcrField("family.lives_with_other", "Convive con: texto escrito junto a «Otros»"),
    OcrField("family.economic_dependent_of", "Depende económicamente de"),
    OcrField("family.household_members", "Miembros del hogar (número)", "int"),
    OcrField("family.student_works", "El estudiante trabaja", "bool"),
    OcrField("family.student_has_children", "El estudiante tiene hijos", "bool"),
    # 06
    OcrField(
        "guardian.who",
        "Representante (casilla)",
        "enum",
        (("father", "Padre"), ("mother", "Madre"), ("other", "Otra persona")),
    ),
    OcrField("guardian.full_name", "Representante: nombre completo"),
    OcrField("guardian.dui", "Representante: DUI"),
    OcrField("guardian.relationship", "Representante: parentesco"),
    OcrField("guardian.address", "Representante: dirección de residencia"),
    OcrField("guardian.phone", "Representante: celular principal"),
    OcrField("guardian.whatsapp", "Representante: ¿tiene WhatsApp?", "bool"),
    OcrField("guardian.alt_phone", "Representante: teléfono alternativo"),
    OcrField("guardian.email", "Representante: correo electrónico"),
    OcrField(
        "guardian.work_and_occupation", "Representante: lugar de trabajo y profesión u oficio"
    ),
    # 07
    OcrField("emergency.contact_name", "Contacto de emergencia alternativo"),
    OcrField("emergency.relationship", "Contacto de emergencia: parentesco"),
    OcrField("emergency.phone", "Contacto de emergencia: teléfono"),
    *_pickup(0),
    *_pickup(1),
    *_pickup(2),
    *_pickup(3),
    # 08
    OcrField("declaration.guardian_signature_name", "Nombre escrito en «firma del representante»"),
    OcrField("declaration.student_signature_name", "Nombre escrito en «firma del estudiante»"),
    OcrField(
        "how_heard",
        "¿Cómo conoció el colegio?",
        "enum",
        (
            ("referral", "Recomendación"),
            ("social", "Redes"),
            ("visit", "Visita"),
            ("expotecnia", "Expotecnia"),
            ("open_house", "Open House"),
            ("other", "Otro"),
        ),
    ),
    # 09
    OcrField("school_use.enrollment_date", "Uso del colegio: fecha de matrícula", "date"),
    OcrField("school_use.file_number", "Uso del colegio: número de expediente"),
    OcrField("school_use.assigned_section", "Uso del colegio: sección asignada"),
    OcrField(
        "school_use.shift",
        "Uso del colegio: turno",
        "enum",
        (("Matutino", "Matutino"), ("Vespertino", "Vespertino")),
    ),
    OcrField(
        "school_use.documentation",
        "Uso del colegio: documentación",
        "enum",
        (("complete", "Completa"), ("pending", "Con pendientes")),
    ),
    OcrField(
        "school_use.pending_documents", "Uso del colegio: documentos pendientes y observaciones"
    ),
    OcrField(
        "school_use.documents_due_date", "Uso del colegio: fecha comprometida de entrega", "date"
    ),
]
FIELD_BY_PATH = {f.path: f for f in FIELDS}


# --- Entrada ---------------------------------------------------------------


class OcrImage(BaseModel):
    media_type: Literal["image/jpeg", "image/png", "image/webp"]
    data: Annotated[str, Field(min_length=100, max_length=MAX_IMAGE_BASE64)]


class OcrRequest(BaseModel):
    image: OcrImage


# --- Lo que devuelve el modelo (salida estructurada) -----------------------

OcrValue = create_model(
    "OcrValue",
    path=(Literal[tuple(FIELD_BY_PATH)], ...),  # type: ignore[valid-type]
    value=(str, ...),
    uncertain=(bool, ...),
)


class OcrPage(BaseModel):
    is_admission_form: bool
    values: list[OcrValue]  # type: ignore[valid-type]


# --- Respuesta del endpoint ------------------------------------------------


class OcrResult(BaseModel):
    is_admission_form: bool
    form: dict
    school_use: dict
    uncertain: list[str]
    fields_read: int
    model: str


def _field_list() -> str:
    lines = []
    for f in FIELDS:
        if f.kind == "enum":
            choices = ", ".join(f"{value} = «{label}»" for value, label in f.options)
            lines.append(f"- {f.path}: {f.label}. Valores: {choices}")
        elif f.kind == "date":
            lines.append(f"- {f.path}: {f.label}. Formato AAAA-MM-DD")
        elif f.kind == "bool":
            lines.append(f"- {f.path}: {f.label}. Valores: true (Sí), false (No)")
        elif f.kind == "int":
            lines.append(f"- {f.path}: {f.label}. Solo el número")
        else:
            lines.append(f"- {f.path}: {f.label}")
    return "\n".join(lines)


SYSTEM_PROMPT = f"""\
Lees fotos o escaneos de la ficha impresa "Solicitud de matrícula" del Colegio \
Coronel Francisco Linares (El Salvador), llenada a mano por madres, padres o \
representantes. Transcribe lo que está escrito en UNA página; la ficha tiene dos \
páginas y la otra se lee aparte.

Página 1: tipo de ingreso, 01 Datos del estudiante, 02 Residencia y procedencia \
académica, 03 Inscripción académica, 04 Salud.
Página 2: 05 Datos familiares, 06 Representante, 07 Emergencias y personas \
autorizadas para retiro, 08 Declaración y firmas, 09 Uso exclusivo del colegio y \
"¿Cómo conoció el colegio?".

Responde en `values` un elemento por cada dato escrito o casilla marcada, con la \
ruta del campo (`path`), el valor (`value`) y `uncertain`. No incluyas los campos \
vacíos.

Reglas:
- Transcribe solo lo escrito. Lo vacío, tachado o ilegible se omite; nunca \
inventes ni completes datos.
- `uncertain`: true si dudas del valor (letra poco clara, casilla ambigua); \
escríbelo igual con tu mejor lectura.
- Nombres y direcciones con mayúscula inicial y tildes correctas en español; no \
corrijas la ortografía de los nombres propios más allá de eso.
- Fechas escritas día/mes/año: devuélvelas como AAAA-MM-DD.
- DUI con el formato 00000000-0. Teléfonos de El Salvador como 0000-0000.
- Una casilla cuenta como marcada si tiene X, ✓, relleno o círculo. Para los \
campos de lista usa exactamente uno de los valores indicados.
- 06 Representante: si está marcada "Mismos datos anteriores", copia los datos de \
esa persona (padre o madre) de la sección 05 y completa con lo escrito en 06. Si \
no hay parentesco escrito y es padre o madre, usa "Padre" o "Madre".
- 08: en firmas transcribe el nombre escrito, no describas la firma.
- 03: en academic.track y academic.program devuelve el CÓDIGO del catálogo del \
colegio (abajo) que corresponde a la casilla marcada; el diplomado o \
especialidad pertenece a su bachillerato.
- "N.º de ficha" impreso arriba no es un dato del estudiante: ignóralo.
- Si la imagen no es una página de esta ficha, devuelve is_admission_form=false y \
`values` vacío.

Campos (path: dato de la ficha):
{_field_list()}
"""


class OcrUnavailableError(ApiError):
    def __init__(self, message: str, status_code: int = status.HTTP_503_SERVICE_UNAVAILABLE):
        super().__init__(status_code, "ADMISSION_OCR_UNAVAILABLE", message)


@lru_cache(maxsize=2)
def _client(api_key: str) -> anthropic.Anthropic:
    return anthropic.Anthropic(api_key=api_key, timeout=TIMEOUT_SECONDS, max_retries=0)


def _catalog_text(tracks: list[dict]) -> str:
    lines = ["Catálogo de bachilleratos del colegio (código: nombre):"]
    for track in tracks:
        lines.append(f"- {track['code']}: {track['name']}")
        for program in track["programs"]:
            lines.append(f"    - {program['code']}: {program['name']}")
    return "\n".join(lines)


def read_page(settings: Settings, tracks: list[dict], image: OcrImage) -> tuple[OcrPage, str]:
    api_key = anthropic_api_key(settings)
    if not api_key:
        raise OcrUnavailableError(
            "La lectura de fichas no está disponible: "
            "falta configurar la llave de la API de Claude."
        )
    try:
        response = _client(api_key).beta.messages.parse(
            model=settings.admission_ocr_model,
            max_tokens=MAX_OUTPUT_TOKENS,
            system=[
                {"type": "text", "text": SYSTEM_PROMPT},
                {"type": "text", "text": _catalog_text(tracks)},
            ],
            messages=[
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "image",
                            "source": {
                                "type": "base64",
                                "media_type": image.media_type,
                                "data": image.data,
                            },
                        },
                        {"type": "text", "text": "Transcribe esta página de la ficha."},
                    ],
                }
            ],
            output_format=OcrPage,
            cache_control={"type": "ephemeral"},
            thinking={"type": "adaptive"},
            # Transcripción con reglas claras: esfuerzo bajo para responder
            # dentro del timeout de la Lambda.
            output_config={"effort": "low"},
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
    except anthropic.AuthenticationError as exc:
        logger.error("Llave de Anthropic inválida para la lectura de fichas")
        raise OcrUnavailableError(
            "La lectura de fichas no está disponible: la llave de la API no es válida."
        ) from exc
    except anthropic.RateLimitError as exc:
        raise OcrUnavailableError(
            "El servicio de lectura está ocupado. Intente de nuevo en un minuto."
        ) from exc
    except anthropic.APITimeoutError as exc:
        raise OcrUnavailableError(
            "La lectura tardó demasiado. Intente de nuevo o con una foto más nítida.",
            status.HTTP_504_GATEWAY_TIMEOUT,
        ) from exc
    except anthropic.BadRequestError as exc:
        logger.error("Solicitud de OCR rechazada por la API de Anthropic: %s", exc.message)
        raise OcrUnavailableError(
            "No se pudo leer la imagen. Use una foto JPG o PNG de la página completa.",
            status.HTTP_422_UNPROCESSABLE_ENTITY,
        ) from exc
    except (anthropic.APIStatusError, anthropic.APIConnectionError) as exc:
        logger.error("Error de la API de Anthropic en la lectura de fichas: %s", exc)
        raise OcrUnavailableError(
            "El servicio de lectura no respondió. Intente de nuevo en unos minutos.",
            status.HTTP_502_BAD_GATEWAY,
        ) from exc

    usage = response.usage
    logger.info(
        "admission_ocr model=%s stop=%s in=%s out=%s",
        response.model,
        response.stop_reason,
        usage.input_tokens,
        usage.output_tokens,
    )
    if response.stop_reason == "refusal":
        raise OcrUnavailableError(
            "No se pudo leer esta imagen. Llene la ficha manualmente.",
            status.HTTP_422_UNPROCESSABLE_ENTITY,
        )
    if response.parsed_output is None:
        raise OcrUnavailableError(
            "La lectura quedó incompleta. Intente de nuevo.", status.HTTP_502_BAD_GATEWAY
        )
    return response.parsed_output, response.model


# --- Conversión y limpieza -------------------------------------------------


def _iso_date(value: str) -> str | None:
    try:
        parsed = date.fromisoformat(value.strip())
    except ValueError:
        return None
    if not 1900 <= parsed.year <= 2100:
        return None
    return parsed.isoformat()


def _convert(field: OcrField, raw: str, tracks: list[dict], read: dict[str, object]):
    """Valor ya tipado, o None si no es válido para ese campo."""
    text = raw.strip()
    if field.kind == "text":
        return text
    if field.kind == "date":
        return _iso_date(text)
    if field.kind == "bool":
        key = text.lower()
        return True if key in TRUE else False if key in FALSE else None
    if field.kind == "int":
        return int(text) if text.isdigit() and 1 <= int(text) <= 50 else None
    if field.kind == "enum":
        return text if text in {value for value, _ in field.options} else None
    if field.path == "academic.track":
        return text if any(t["code"] == text for t in tracks) else None
    # academic.program: debe ser del bachillerato leído.
    track = next((t for t in tracks if t["code"] == read.get("academic.track")), None)
    return text if track and any(p["code"] == text for p in track["programs"]) else None


def _set(target: dict, path: str, value) -> None:
    parts = path.split(".")
    for i, part in enumerate(parts[:-1]):
        if parts[i + 1].isdigit():
            items = target.setdefault(part, [])
            index = int(parts[i + 1])
            while len(items) <= index:
                items.append({})
            return _set(items[index], ".".join(parts[i + 2 :]), value)
        target = target.setdefault(part, {})
    target[parts[-1]] = value


def clean(page: OcrPage, tracks: list[dict]) -> tuple[dict, dict, list[str]]:
    """Formulario parcial y sección 09 listos para precargar, sin valores que el
    formulario rechazaría (fechas o correos mal leídos, opciones o códigos fuera
    de la lista); lo que se descarta queda marcado como dudoso."""
    uncertain: set[str] = set()
    read: dict[str, object] = {}
    # El bachillerato primero: el diplomado se valida contra él.
    values = sorted(page.values, key=lambda item: item.path != "academic.track")
    for item in values:
        field = FIELD_BY_PATH[item.path]
        if not item.value.strip() or item.path in read:
            continue
        value = _convert(field, item.value, tracks, read)
        if value in (None, ""):
            uncertain.add(item.path)
            continue
        read[item.path] = value
        if item.uncertain:
            uncertain.add(item.path)

    birth = read.get("student.birth_date")
    if isinstance(birth, str) and birth > date.today().isoformat():
        del read["student.birth_date"]
        uncertain.add("student.birth_date")
    for path in ("student.email", "guardian.email"):
        if path in read and not EMAIL.match(str(read[path])):
            del read[path]
            uncertain.add(path)

    form: dict = {}
    school_use: dict = {}
    for path, value in read.items():
        if path.startswith("school_use."):
            school_use[path.removeprefix("school_use.")] = value
        else:
            _set(form, path, value)
    pickups = form.get("emergency", {}).get("authorized_pickups")
    if pickups is not None:
        # Solo autorizados con nombre, renumerados como los mostrará el formulario.
        renumber = {
            old: new
            for new, old in enumerate(
                i for i, person in enumerate(pickups) if person.get("full_name")
            )
        }
        form["emergency"]["authorized_pickups"] = [pickups[old] for old in renumber]
        prefix = "emergency.authorized_pickups."
        remapped = set()
        for path in uncertain:
            if path.startswith(prefix):
                old, key = path.removeprefix(prefix).split(".", 1)
                if int(old) in renumber:
                    remapped.add(f"{prefix}{renumber[int(old)]}.{key}")
            else:
                remapped.add(path)
        uncertain = remapped
    return form, school_use, sorted(uncertain)


@router.post("/ocr", response_model=OcrResult)
def read_admission_page(
    payload: OcrRequest,
    db: Session = Depends(get_db),
    current: CurrentMembership = Depends(require_permission(ADMISSIONS_MANAGE)),
    settings: Settings = Depends(get_settings),
) -> OcrResult:
    tracks = catalog.get_public_catalog(db, current.school_id)
    page, model = read_page(settings, tracks, payload.image)
    form, school_use, uncertain = clean(page, tracks)
    return OcrResult(
        is_admission_form=page.is_admission_form,
        form=form,
        school_use=school_use,
        uncertain=uncertain,
        fields_read=sum(1 for _ in _leaves(form)) + len(school_use),
        model=model,
    )


def _leaves(value):
    if isinstance(value, dict):
        for item in value.values():
            yield from _leaves(item)
    elif isinstance(value, list):
        for item in value:
            yield from _leaves(item)
    else:
        yield value
