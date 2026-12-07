// Carga masiva de fichas de matrícula desde CSV (Matrícula > Carga masiva). Una
// columna por cada campo del formulario (secciones 01–09), más sección y pago.
// Debe coincidir con apps/api/app/modules/admissions/bulk_columns.py, que es quien
// valida de verdad; aquí se usa para mapear columnas, marcar errores obvios antes
// de enviar y generar la plantilla y los CSV de valores permitidos.

import { normalizeDate, normalizeHeader } from "./csvImport";
import type { CatalogTrack, EnrollmentOptions } from "./admissions";

export type AdmissionGroup =
  | "s01" | "s02" | "s03" | "s04" | "s05" | "s06" | "s07" | "s08" | "s09" | "pago";

export const GROUP_LABELS: Record<AdmissionGroup, string> = {
  s01: "01 · Datos del estudiante",
  s02: "02 · Residencia y procedencia",
  s03: "03 · Información académica",
  s04: "04 · Salud",
  s05: "05 · Familia",
  s06: "06 · Representante",
  s07: "07 · Emergencia y personas autorizadas",
  s08: "08 · Declaración",
  s09: "09 · Uso exclusivo del colegio",
  pago: "Pago de la matrícula",
};

type Kind = "text" | "date" | "enum" | "bool" | "int" | "email" | "catalog";

/** Valor que se escribe en el CSV y qué significa. */
export type AllowedValue = [value: string, meaning: string];

export interface AdmissionFieldDef {
  key: string;
  label: string;
  group: AdmissionGroup;
  kind: Kind;
  required?: boolean;
  description: string;
  example: string;
  synonyms: string[];
  /** Listas fijas: valores aceptados. */
  values?: AllowedValue[];
}

const YES_NO: AllowedValue[] = [["si", "Sí"], ["no", "No"]];

export const FIXED_VALUES: Record<string, AllowedValue[]> = {
  tipo_ingreso: [["nuevo", "Nuevo ingreso"], ["antiguo", "Antiguo ingreso"], ["reingreso", "Reingreso"]],
  sexo: [["F", "Femenino"], ["M", "Masculino"]],
  zona: [["urbana", "Urbana"], ["rural", "Rural"]],
  transporte: [["propio", "Propio"], ["publico", "Público"], ["familiar", "Familiar"], ["otro", "Otro (detállelo en transporte_otro)"]],
  vive_con: [["ambos", "Padre y madre"], ["padre", "Padre"], ["madre", "Madre"], ["otro", "Otros (detállelo en vive_con_otro)"]],
  representante_es: [["madre", "La madre"], ["padre", "El padre"], ["otro", "Otra persona (indique el parentesco)"]],
  como_conocio: [["recomendacion", "Recomendación"], ["redes sociales", "Redes sociales"], ["visita", "Visita"], ["expotecnia", "Expotecnia"], ["open house", "Open House"], ["otro", "Otro"]],
  grado: [["1", "Primer año"], ["2", "Segundo año"], ["3", "Tercer año"]],
  turno: [["matutino", "Matutino"], ["vespertino", "Vespertino"]],
  documentacion: [["completa", "Completa"], ["pendiente", "Con pendientes"]],
  forma_pago: [["efectivo", "Efectivo (por el monto exacto de la matrícula)"], ["tarjeta", "Tarjeta (requiere autorizacion)"]],
  estudiante_trabaja: YES_NO,
  estudiante_tiene_hijos: YES_NO,
  representante_whatsapp: YES_NO,
};

function f(
  key: string, label: string, group: AdmissionGroup, kind: Kind, example: string,
  description = "", options: { required?: boolean; synonyms?: string[] } = {},
): AdmissionFieldDef {
  return {
    key, label, group, kind, example, description,
    required: options.required,
    synonyms: [key, label, ...(options.synonyms ?? [])],
    values: FIXED_VALUES[key],
  };
}

function parent(prefix: "padre" | "madre", who: string): AdmissionFieldDef[] {
  return [
    f(`${prefix}_nombre`, `Nombre ${who}`, "s05", "text", prefix === "padre" ? "Juan Martínez" : "Rosa López"),
    f(`${prefix}_dui`, `DUI ${who}`, "s05", "text", "01234567-8"),
    f(`${prefix}_direccion`, `Dirección ${who}`, "s05", "text", "Col. Las Flores, Apopa"),
    f(`${prefix}_telefono`, `Teléfono ${who}`, "s05", "text", "7777-0000"),
    f(`${prefix}_lugar_trabajo`, `Lugar de trabajo ${who}`, "s05", "text", "Alcaldía de Apopa"),
    f(`${prefix}_ocupacion`, `Ocupación ${who}`, "s05", "text", "Contadora"),
  ];
}

function pickup(n: number): AdmissionFieldDef[] {
  return [
    f(`autorizado${n}_nombre`, `Autorizado ${n}: nombre`, "s07", "text", n === 1 ? "Carlos López" : ""),
    f(`autorizado${n}_parentesco`, `Autorizado ${n}: parentesco`, "s07", "text", n === 1 ? "tío" : ""),
    f(`autorizado${n}_dui`, `Autorizado ${n}: DUI`, "s07", "text", ""),
  ];
}

export const ADMISSION_FIELDS: AdmissionFieldDef[] = [
  f("tipo_ingreso", "Tipo de ingreso", "s01", "enum", "nuevo", "Vacío: nuevo.", { synonyms: ["ingreso"] }),
  f("nombres", "Nombres", "s01", "text", "Ana Sofía", "Según la partida de nacimiento.", { required: true, synonyms: ["nombre"] }),
  f("apellidos", "Apellidos", "s01", "text", "Martínez López", "Según la partida de nacimiento.", { required: true, synonyms: ["apellido"] }),
  f("nie", "NIE", "s01", "text", "1234567", "Número de identificación del estudiante."),
  f("dui_estudiante", "DUI del estudiante", "s01", "text", "", "Si ya es mayor de edad."),
  f("fecha_nacimiento", "Fecha de nacimiento", "s01", "date", "15/04/2011", "DD/MM/AAAA o AAAA-MM-DD.", { required: true, synonyms: ["nacimiento"] }),
  f("nacionalidad", "Nacionalidad", "s01", "text", "Salvadoreña"),
  f("sexo", "Sexo", "s01", "enum", "F", "", { required: true, synonyms: ["genero"] }),
  f("telefono_estudiante", "Teléfono del estudiante", "s01", "text", "7000-1000"),
  f("correo_estudiante", "Correo del estudiante", "s01", "email", "ana@example.com"),

  f("direccion", "Dirección", "s02", "text", "Col. Las Flores, Apopa", "Dirección de residencia.", { synonyms: ["domicilio"] }),
  f("departamento", "Departamento", "s02", "text", "San Salvador"),
  f("municipio", "Municipio", "s02", "text", "San Salvador Norte"),
  f("distrito", "Distrito", "s02", "text", "Apopa"),
  f("zona", "Zona", "s02", "enum", "urbana"),
  f("transporte", "Transporte", "s02", "enum", "publico"),
  f("transporte_otro", "Otro transporte", "s02", "text", "", "Si transporte es «otro»."),
  f("centro_escolar_anterior", "Centro escolar anterior", "s02", "text", "Centro Escolar de Apopa"),
  f("ultimo_grado_aprobado", "Último grado aprobado", "s02", "text", "9.º grado"),
  f("grado_seccion_actual", "Grado y sección actual", "s02", "text", "9.º A"),

  f("grado", "Grado", "s03", "enum", "1", "1, 2 o 3.", { required: true, synonyms: ["año"] }),
  f("bachillerato", "Bachillerato", "s03", "catalog", "Bachillerato General con Diplomado",
    "Nombre o código, como en el CSV de bachilleratos.", { required: true, synonyms: ["tipo de bachillerato", "modalidad"] }),
  f("opcion", "Diplomado o especialidad", "s03", "catalog", "Desarrollo de Software",
    "Obligatoria si el bachillerato la lleva; ver el CSV de bachilleratos.", { synonyms: ["diplomado", "especialidad"] }),

  f("salud_condiciones", "Condiciones de salud", "s04", "text", "Asma"),
  f("salud_medicamentos", "Medicamentos", "s04", "text", "Inhalador"),
  f("salud_apoyos", "Necesidades de apoyo", "s04", "text", ""),

  ...parent("padre", "del padre"),
  ...parent("madre", "de la madre"),
  f("vive_con", "Convive con", "s05", "enum", "ambos"),
  f("vive_con_otro", "¿Con quién convive?", "s05", "text", "", "Si vive_con es «otro»."),
  f("dependiente_economico", "Depende económicamente de", "s05", "text", "Madre"),
  f("personas_hogar", "Personas en el hogar", "s05", "int", "4"),
  f("estudiante_trabaja", "El estudiante trabaja", "s05", "bool", "no"),
  f("estudiante_tiene_hijos", "Tiene hijos", "s05", "bool", "no"),

  f("representante_es", "El representante es", "s06", "enum", "madre", "Vacío: se deduce del parentesco."),
  f("representante", "Nombre del representante", "s06", "text", "Rosa López", "Se crea o reutiliza en Tutores.", { required: true, synonyms: ["tutor", "encargado", "responsable"] }),
  f("representante_dui", "DUI del representante", "s06", "text", "01234567-8", "Recomendado: identifica al tutor de hermanos.", { synonyms: ["dui"] }),
  f("representante_parentesco", "Parentesco", "s06", "text", "madre", "madre, padre, abuela, tío…", { synonyms: ["parentesco"] }),
  f("representante_direccion", "Dirección del representante", "s06", "text", "Col. Las Flores, Apopa"),
  f("representante_celular", "Celular del representante", "s06", "text", "7777-0000", "", { required: true, synonyms: ["celular", "telefono"] }),
  f("representante_whatsapp", "¿Tiene WhatsApp?", "s06", "bool", "si", "", { synonyms: ["whatsapp"] }),
  f("representante_otro_telefono", "Otro teléfono", "s06", "text", "2200-0000"),
  f("representante_correo", "Correo del representante", "s06", "email", "rosa@example.com", "", { synonyms: ["correo", "email"] }),
  f("representante_trabajo", "Lugar de trabajo y ocupación", "s06", "text", "Alcaldía de Apopa, contadora"),

  f("emergencia_nombre", "Contacto de emergencia", "s07", "text", "Carlos López"),
  f("emergencia_parentesco", "Parentesco (emergencia)", "s07", "text", "tío"),
  f("emergencia_telefono", "Teléfono de emergencia", "s07", "text", "7000-4000"),
  ...pickup(1), ...pickup(2), ...pickup(3), ...pickup(4),

  f("firma_representante", "Firma del representante", "s08", "text", "Rosa López", "Vacío: el nombre del representante."),
  f("firma_estudiante", "Firma del estudiante", "s08", "text", "Ana Sofía Martínez"),
  f("como_conocio", "¿Cómo conoció el colegio?", "s08", "enum", "redes sociales"),

  f("fecha_matricula", "Fecha de matrícula", "s09", "date", "07/12/2026", "Vacío: la fecha de pago del lote."),
  f("expediente", "N.º de expediente", "s09", "text", "", "Vacío: <año>-<ficha>. Si ya existe, se vincula ese alumno.", { synonyms: ["numero de expediente"] }),
  f("seccion", "Sección", "s09", "catalog", "Primer año · A", "Como en el CSV de secciones. Vacía: la sección por defecto del lote.", { synonyms: ["sección asignada"] }),
  f("turno", "Turno", "s09", "enum", "matutino"),
  f("documentacion", "Documentación", "s09", "enum", "completa"),
  f("documentos_pendientes", "Documentos pendientes", "s09", "text", "", "Si documentacion es «pendiente»."),
  f("fecha_entrega_documentos", "Fecha de entrega", "s09", "date", "", "Fecha comprometida de entrega."),

  f("forma_pago", "Forma de pago", "pago", "enum", "efectivo", "Vacío: efectivo."),
  f("autorizacion", "N.º de autorización", "pago", "text", "", "Obligatorio con tarjeta.", { synonyms: ["voucher"] }),
];

export const ADMISSION_FIELD_BY_KEY = Object.fromEntries(ADMISSION_FIELDS.map((field) => [field.key, field]));

export type AdmissionMapping = Record<string, number | null>;
export type AdmissionRowValues = Record<string, string>;

export function autoMapAdmission(headers: string[]): AdmissionMapping {
  const normalized = headers.map(normalizeHeader);
  const used = new Set<number>();
  const mapping: AdmissionMapping = {};
  // Primero los nombres exactos de la plantilla; después, sinónimos y etiquetas.
  for (const field of ADMISSION_FIELDS) {
    const index = normalized.findIndex((header, i) => !used.has(i) && header === normalizeHeader(field.key));
    mapping[field.key] = index >= 0 ? index : null;
    if (index >= 0) used.add(index);
  }
  for (const field of ADMISSION_FIELDS) {
    if (mapping[field.key] !== null) continue;
    const synonyms = field.synonyms.map(normalizeHeader);
    const index = normalized.findIndex((header, i) => !used.has(i) && synonyms.includes(header));
    mapping[field.key] = index >= 0 ? index : null;
    if (index >= 0) used.add(index);
  }
  return mapping;
}

const accepted = (key: string, value: string) => {
  const plain = normalizeHeader(value);
  if (key === "grado") return /^(1|2|3|1o|2o|3o|primero?|segundo|tercero?|primer ano|segundo ano|tercer ano)$/.test(plain.replace(/[°º]/g, "o"));
  if (key === "sexo") return /^(f|m|femenino|masculino|mujer|hombre)$/.test(plain);
  if (FIXED_VALUES[key] === YES_NO) return /^(si|s|x|1|no|n|0)$/.test(plain);
  const synonyms: Record<string, string[]> = {
    tipo_ingreso: ["nuevo ingreso", "antiguo ingreso"],
    vive_con: ["padre y madre", "otros"],
    como_conocio: ["redes", "recomendacion", "casa abierta", "referido"],
    documentacion: ["con pendientes"],
  };
  return [...(FIXED_VALUES[key] ?? []).map(([v]) => normalizeHeader(v)), ...(synonyms[key] ?? [])].includes(plain);
};

export function admissionRowIssues(
  values: AdmissionRowValues,
  options: { hasDefaultSection: boolean },
): Record<string, string> {
  const issues: Record<string, string> = {};
  for (const field of ADMISSION_FIELDS) {
    const value = values[field.key] ?? "";
    if (field.required && !value) issues[field.key] = "Obligatorio.";
    else if (value.length > 300) issues[field.key] = "Máximo 300 caracteres.";
    else if (!value) continue;
    else if (field.kind === "date" && normalizeDate(value) === null) issues[field.key] = "Fecha no válida (DD/MM/AAAA).";
    else if (field.kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) issues[field.key] = "Correo no válido.";
    else if (field.kind === "int" && !/^\d+$/.test(value)) issues[field.key] = "Debe ser un número.";
    else if ((field.kind === "enum" || field.kind === "bool") && !accepted(field.key, value)) {
      issues[field.key] = `Use: ${(field.values ?? []).map(([v]) => v).join(", ")}.`;
    }
  }
  if (normalizeHeader(values.forma_pago ?? "") === "tarjeta" && !values.autorizacion) issues.autorizacion = "Obligatorio con tarjeta.";
  if (!values.seccion && !options.hasDefaultSection) issues.seccion = "Indique la sección o elija una por defecto.";
  return issues;
}

function csvCell(value: string): string {
  const flat = value.replace(/[\r\n]+/g, " ");
  return /[",;]/.test(flat) ? `"${flat.replace(/"/g, '""')}"` : flat;
}

function csvText(rows: string[][]): string {
  return `${rows.map((row) => row.map(csvCell).join(",")).join("\n")}\n`;
}

/** CSV canónico para el servidor: línea N = fila rows[N - 2]. */
export function buildAdmissionCsv(rows: AdmissionRowValues[], fields: string[]): string {
  return csvText([
    fields,
    ...rows.map((row) => fields.map((field) => {
      const value = row[field] ?? "";
      return ADMISSION_FIELD_BY_KEY[field]?.kind === "date" ? normalizeDate(value) ?? value : value;
    })),
  ]);
}

// ---- Descargas: plantilla y valores permitidos ----

export function downloadCsv(name: string, rows: string[][]) {
  // BOM para que Excel abra las tildes bien.
  const blob = new Blob(["﻿", csvText(rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** Plantilla con todas las columnas y una fila de ejemplo. */
export function templateRows(): string[][] {
  return [ADMISSION_FIELDS.map((field) => field.key), ADMISSION_FIELDS.map((field) => field.example)];
}

/** Listas fijas: columna, valor que se escribe y qué significa. */
export function fixedValueRows(): string[][] {
  return [
    ["columna", "valor", "significado"],
    ...ADMISSION_FIELDS.flatMap((field) => (field.values ?? []).map(([value, meaning]) => [field.key, value, meaning])),
  ];
}

/** Bachilleratos activos del colegio, con su diplomado o especialidad. */
export function catalogRows(catalog: CatalogTrack[]): string[][] {
  const rows = [["bachillerato", "codigo_bachillerato", "tipo_de_opcion", "opcion", "codigo_opcion"]];
  for (const track of catalog.filter((t) => t.active)) {
    const programs = track.programs.filter((p) => p.active);
    if (!track.option_label || programs.length === 0) {
      rows.push([track.name, track.code, track.option_label ?? "(no lleva)", "", ""]);
    }
    for (const program of programs) {
      rows.push([track.name, track.code, track.option_label ?? "", program.name, program.code]);
    }
  }
  return rows;
}

/** Secciones del año: el texto de la columna `seccion`. */
export function sectionRows(options: EnrollmentOptions): string[][] {
  return [
    ["seccion", "grado", "nombre_seccion"],
    ...options.sections.map((section) => [
      section.grade_level_name ? `${section.grade_level_name} · ${section.name}` : section.name,
      section.grade_level_name ?? "",
      section.name,
    ]),
  ];
}

// ---- Vista previa del servidor ----

export interface AdmissionBatchRow {
  line: number;
  name: string;
  action: "create" | "link" | "error";
  message: string | null;
  student_number: string | null;
  academic: string | null;
  section: string | null;
  guardian: string | null;
  guardian_action: "create" | "reuse" | "batch" | null;
  payment: string | null;
}

export interface AdmissionBatchPreview {
  rows: AdmissionBatchRow[];
  preview_token: string;
  plan_name: string;
  enrollment_fee: string;
  created: number;
}

export interface AdmissionBatchInput {
  school_year: number;
  payment_plan_id: string;
  default_section_id: string | null;
  paid_at: string | null;
  csv_text: string;
}
