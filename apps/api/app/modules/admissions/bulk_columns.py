"""Columnas del CSV de carga masiva: TODOS los campos de la ficha de matrícula
(secciones 01–09 del formulario impreso) más sección y pago.

Cada columna dice a qué campo de `AdmissionForm` / `SchoolUseData` va y de qué
tipo es. Las listas fijas (`ENUMS`) aceptan el texto en español que ve el
personal (y también el código interno); la plantilla y los CSV de valores
permitidos del frontend (lib/admissionImport.ts) usan los mismos valores.

Bachillerato, diplomado/especialidad, grado y sección no van aquí: dependen del
catálogo del colegio y del año, y los resuelve bulk.py.
"""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass
from datetime import date
from typing import Literal

Kind = Literal["text", "date", "enum", "bool", "int"]


def plain(text: str | None) -> str:
    value = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    return " ".join(value.lower().replace("·", " ").replace("-", " ").replace("_", " ").split())


@dataclass(frozen=True)
class Column:
    key: str
    # Ruta en el formulario ("student.first_names") o en la sección 09 ("school_use.shift").
    path: str | None
    label: str
    kind: Kind = "text"
    required: bool = False


ENUMS: dict[str, dict[str, str]] = {
    "tipo_ingreso": {
        "nuevo": "new", "nuevo ingreso": "new", "new": "new",
        "antiguo": "returning", "antiguo ingreso": "returning", "returning": "returning",
        "reingreso": "reentry", "reentry": "reentry",
    },
    "sexo": {"f": "F", "femenino": "F", "mujer": "F", "m": "M", "masculino": "M", "hombre": "M"},
    "zona": {"urbana": "urban", "urbano": "urban", "urban": "urban", "rural": "rural"},
    "transporte": {
        "propio": "own", "own": "own", "publico": "public", "public": "public",
        "familiar": "family", "family": "family", "otro": "other", "other": "other",
    },
    "vive_con": {
        "ambos": "both", "padre y madre": "both", "both": "both",
        "padre": "father", "father": "father", "madre": "mother", "mother": "mother",
        "otro": "other", "otros": "other", "other": "other",
    },
    "representante_es": {
        "padre": "father", "father": "father", "madre": "mother", "mother": "mother",
        "otro": "other", "other": "other",
    },
    "como_conocio": {
        "recomendacion": "referral", "referido": "referral", "referral": "referral",
        "redes sociales": "social", "redes": "social", "social": "social",
        "visita": "visit", "visit": "visit", "expotecnia": "expotecnia",
        "open house": "open_house", "casa abierta": "open_house", "open_house": "open_house",
        "otro": "other", "other": "other",
    },
    "turno": {"matutino": "Matutino", "vespertino": "Vespertino"},
    "documentacion": {
        "completa": "complete", "complete": "complete",
        "pendiente": "pending", "con pendientes": "pending", "pending": "pending",
    },
    "forma_pago": {"efectivo": "cash", "cash": "cash", "tarjeta": "card", "card": "card"},
}

# Valor que se muestra en los mensajes de error (el primero de cada lista).
ENUM_HINTS = {
    "tipo_ingreso": "nuevo, antiguo o reingreso",
    "sexo": "F o M",
    "zona": "urbana o rural",
    "transporte": "propio, publico, familiar u otro",
    "vive_con": "ambos, padre, madre u otro",
    "representante_es": "padre, madre u otro",
    "como_conocio": "recomendacion, redes sociales, visita, expotecnia, open house u otro",
    "turno": "matutino o vespertino",
    "documentacion": "completa o pendiente",
    "forma_pago": "efectivo o tarjeta",
}

YES = {"si", "s", "x", "1", "true", "verdadero", "yes"}
NO = {"no", "n", "0", "false", "falso"}


def _parent(prefix: str, who: str, path: str) -> list[Column]:
    return [
        Column(f"{prefix}_nombre", f"family.{path}.full_name", f"Nombre {who}"),
        Column(f"{prefix}_dui", f"family.{path}.dui", f"DUI {who}"),
        Column(f"{prefix}_direccion", f"family.{path}.address", f"Dirección {who}"),
        Column(f"{prefix}_telefono", f"family.{path}.phone", f"Teléfono {who}"),
        Column(f"{prefix}_lugar_trabajo", f"family.{path}.workplace", f"Lugar de trabajo {who}"),
        Column(f"{prefix}_ocupacion", f"family.{path}.occupation", f"Ocupación {who}"),
    ]


def _pickup(n: int) -> list[Column]:
    base = f"emergency.authorized_pickups.{n - 1}"
    return [
        Column(f"autorizado{n}_nombre", f"{base}.full_name", f"Autorizado {n}: nombre"),
        Column(f"autorizado{n}_parentesco", f"{base}.relationship", f"Autorizado {n}: parentesco"),
        Column(f"autorizado{n}_dui", f"{base}.dui", f"Autorizado {n}: DUI"),
    ]


COLUMNS: list[Column] = [
    Column("tipo_ingreso", "entry_type", "Tipo de ingreso", "enum"),
    # 01 Datos del estudiante
    Column("nombres", "student.first_names", "Nombres", required=True),
    Column("apellidos", "student.last_names", "Apellidos", required=True),
    Column("nie", "student.nie", "NIE"),
    Column("dui_estudiante", "student.dui", "DUI del estudiante"),
    Column("fecha_nacimiento", "student.birth_date", "Fecha de nacimiento", "date", True),
    Column("nacionalidad", "student.nationality", "Nacionalidad"),
    Column("sexo", "student.sex", "Sexo", "enum", True),
    Column("telefono_estudiante", "student.phone", "Teléfono del estudiante"),
    Column("correo_estudiante", "student.email", "Correo del estudiante"),
    # 02 Residencia y procedencia
    Column("direccion", "residence.address", "Dirección"),
    Column("departamento", "residence.department", "Departamento"),
    Column("municipio", "residence.municipality", "Municipio"),
    Column("distrito", "residence.district", "Distrito"),
    Column("zona", "residence.zone", "Zona", "enum"),
    Column("transporte", "residence.transport", "Transporte", "enum"),
    Column("transporte_otro", "residence.transport_other", "Otro transporte"),
    Column("centro_escolar_anterior", "residence.previous_school", "Centro escolar anterior"),
    Column("ultimo_grado_aprobado", "residence.last_grade_passed", "Último grado aprobado"),
    Column("grado_seccion_actual", "residence.current_grade_section", "Grado y sección actual"),
    # 03 Información académica (resuelta con el catálogo en bulk.py)
    Column("grado", None, "Grado", required=True),
    Column("bachillerato", None, "Bachillerato", required=True),
    Column("opcion", None, "Diplomado o especialidad"),
    # 04 Salud
    Column("salud_condiciones", "health.conditions", "Condiciones de salud"),
    Column("salud_medicamentos", "health.medications", "Medicamentos"),
    Column("salud_apoyos", "health.support_needs", "Necesidades de apoyo"),
    # 05 Familia
    *_parent("padre", "del padre", "father"),
    *_parent("madre", "de la madre", "mother"),
    Column("vive_con", "family.lives_with", "Convive con", "enum"),
    Column("vive_con_otro", "family.lives_with_other", "¿Con quién convive?"),
    Column("dependiente_economico", "family.economic_dependent_of", "Depende económicamente de"),
    Column("personas_hogar", "family.household_members", "Personas en el hogar", "int"),
    Column("estudiante_trabaja", "family.student_works", "El estudiante trabaja", "bool"),
    Column("estudiante_tiene_hijos", "family.student_has_children", "Tiene hijos", "bool"),
    # 06 Representante
    Column("representante_es", "guardian.who", "El representante es", "enum"),
    Column("representante", "guardian.full_name", "Nombre del representante", required=True),
    Column("representante_dui", "guardian.dui", "DUI del representante"),
    Column("representante_parentesco", "guardian.relationship", "Parentesco"),
    Column("representante_direccion", "guardian.address", "Dirección del representante"),
    Column("representante_celular", "guardian.phone", "Celular del representante", required=True),
    Column("representante_whatsapp", "guardian.whatsapp", "¿Tiene WhatsApp?", "bool"),
    Column("representante_otro_telefono", "guardian.alt_phone", "Otro teléfono"),
    Column("representante_correo", "guardian.email", "Correo del representante"),
    Column("representante_trabajo", "guardian.work_and_occupation", "Lugar de trabajo y ocupación"),
    # 07 Emergencia y personas autorizadas
    Column("emergencia_nombre", "emergency.contact_name", "Contacto de emergencia"),
    Column("emergencia_parentesco", "emergency.relationship", "Parentesco (emergencia)"),
    Column("emergencia_telefono", "emergency.phone", "Teléfono de emergencia"),
    *_pickup(1), *_pickup(2), *_pickup(3), *_pickup(4),
    # 08 Declaración
    Column("firma_representante", "declaration.guardian_signature_name", "Firma del representante"),
    Column("firma_estudiante", "declaration.student_signature_name", "Firma del estudiante"),
    Column("como_conocio", "how_heard", "¿Cómo conoció el colegio?", "enum"),
    # 09 Uso exclusivo del colegio
    Column("fecha_matricula", "school_use.enrollment_date", "Fecha de matrícula", "date"),
    Column("expediente", "school_use.file_number", "N.º de expediente"),
    Column("seccion", None, "Sección"),
    Column("turno", "school_use.shift", "Turno", "enum"),
    Column("documentacion", "school_use.documentation", "Documentación", "enum"),
    Column("documentos_pendientes", "school_use.pending_documents", "Documentos pendientes"),
    Column("fecha_entrega_documentos", "school_use.documents_due_date", "Fecha de entrega", "date"),
    # Pago de la matrícula
    Column("forma_pago", None, "Forma de pago", "enum"),
    Column("autorizacion", None, "N.º de autorización"),
]
COLUMN_BY_KEY = {column.key: column for column in COLUMNS}


def parse_date(value: str) -> date | None:
    value = value.strip()
    try:
        if len(value) == 10 and value[4] == "-":
            return date.fromisoformat(value)
        parts = value.replace("-", "/").replace(".", "/").split("/")
        if len(parts) == 3 and len(parts[2]) == 4:
            return date(int(parts[2]), int(parts[1]), int(parts[0]))
    except ValueError:
        return None
    return None


def enum_value(key: str, raw: str) -> str | None:
    return ENUMS[key].get(plain(raw))


def _set(target: dict, path: str, value) -> None:
    parts = path.split(".")
    for i, part in enumerate(parts[:-1]):
        nxt = parts[i + 1]
        if nxt.isdigit():
            target = target.setdefault(part, [])
            index = int(nxt)
            while len(target) <= index:
                target.append({})
            target = target[index]
            # La ruta continúa después del índice.
            return _set(target, ".".join(parts[i + 2:]), value)
        target = target.setdefault(part, {})
    target[parts[-1]] = value


def build(values: dict[str, str]) -> tuple[dict, dict, str | None]:
    """Formulario (secciones 01–08) y sección 09 a partir de una fila, o un
    mensaje con el primer dato no válido. Grado, bachillerato, opción, sección y
    pago los agrega bulk.py."""
    form: dict = {}
    school_use: dict = {}
    for column in COLUMNS:
        raw = values.get(column.key, "").strip()
        if column.path is None or not raw:
            continue
        if column.kind == "date":
            parsed = parse_date(raw)
            if parsed is None:
                return {}, {}, f"{column.label}: fecha no válida (use DD/MM/AAAA)."
            value = parsed.isoformat()
        elif column.kind == "enum":
            value = enum_value(column.key, raw)
            if value is None:
                hint = ENUM_HINTS[column.key]
                return {}, {}, f"{column.label}: «{raw}» no es válido (use {hint})."
        elif column.kind == "bool":
            key = plain(raw)
            if key not in YES | NO:
                return {}, {}, f"{column.label}: use si o no."
            value = key in YES
        elif column.kind == "int":
            if not raw.isdigit():
                return {}, {}, f"{column.label}: debe ser un número."
            value = int(raw)
        else:
            value = raw
        if column.path.startswith("school_use."):
            school_use[column.path.removeprefix("school_use.")] = value
        else:
            _set(form, column.path, value)

    guardian = form.setdefault("guardian", {})
    if "who" not in guardian:
        # Sin "representante_es": se deduce del parentesco (madre, padre u otro).
        guardian["who"] = {"madre": "mother", "padre": "father"}.get(
            plain(guardian.get("relationship")), "other"
        )
    form.setdefault("entry_type", "new")
    declaration = form.setdefault("declaration", {})
    declaration["accepted"] = True
    declaration.setdefault("guardian_signature_name", guardian.get("full_name", ""))
    pickups = form.get("emergency", {}).get("authorized_pickups")
    if pickups:
        # Autorizados sin nombre (columnas vacías) no cuentan.
        form["emergency"]["authorized_pickups"] = [p for p in pickups if p.get("full_name")]
        if any(not p.get("full_name") and len(p) for p in pickups):
            return {}, {}, "Cada persona autorizada necesita su nombre."
    return form, school_use, None
