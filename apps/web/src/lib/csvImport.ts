// Lectura de CSV en el navegador para la matrícula masiva: permite mostrar el
// contenido, mapear columnas y corregir celdas ANTES de mandarlo al servidor.
// El backend (academics/bulk_enrollment.py) vuelve a validar todo; aquí solo se
// normaliza el archivo a las columnas canónicas de la plantilla.

export type ImportField =
  | "matricula"
  | "nombres"
  | "apellidos"
  | "fecha_nacimiento"
  | "tutor_nombre"
  | "tutor_parentesco"
  | "tutor_telefono"
  | "tutor_correo"
  | "tutor_dui";

export interface FieldDef {
  key: ImportField;
  label: string;
  group: "alumno" | "tutor";
  required?: boolean;
  description: string;
  example: string;
  synonyms: string[];
}

export const IMPORT_FIELDS: FieldDef[] = [
  {
    key: "matricula", label: "Matrícula", group: "alumno", required: true,
    description: "Número único del alumno. Si ya existe en el sistema, se usa ese expediente.",
    example: "2027-0101",
    synonyms: ["matricula", "numero", "numero de alumno", "no", "codigo", "carnet", "nie", "student_number", "id"],
  },
  {
    key: "nombres", label: "Nombres", group: "alumno",
    description: "Obligatorio solo para alumnos nuevos.",
    example: "Ana Sofía",
    synonyms: ["nombres", "nombre", "primer nombre", "first_name", "nombre del alumno"],
  },
  {
    key: "apellidos", label: "Apellidos", group: "alumno",
    description: "Obligatorio solo para alumnos nuevos.",
    example: "López Martínez",
    synonyms: ["apellidos", "apellido", "last_name", "apellidos del alumno"],
  },
  {
    key: "fecha_nacimiento", label: "Fecha de nacimiento", group: "alumno",
    description: "DD/MM/AAAA o AAAA-MM-DD.",
    example: "14/03/2015",
    synonyms: ["fecha_nacimiento", "fecha de nacimiento", "nacimiento", "f nacimiento", "fnac", "birth_date", "cumpleanos"],
  },
  {
    key: "tutor_nombre", label: "Nombre del tutor", group: "tutor",
    description: "Obligatorio si el tutor no existe todavía en el sistema.",
    example: "María Martínez de López",
    synonyms: ["tutor_nombre", "tutor", "nombre tutor", "nombre del tutor", "encargado", "responsable", "padre o madre"],
  },
  {
    key: "tutor_parentesco", label: "Parentesco", group: "tutor",
    description: "Relación con el alumno: madre, padre, abuela…",
    example: "madre",
    synonyms: ["tutor_parentesco", "parentesco", "relacion", "relacion con el alumno"],
  },
  {
    key: "tutor_telefono", label: "Teléfono del tutor", group: "tutor",
    description: "Teléfono de contacto.",
    example: "7012-3456",
    synonyms: ["tutor_telefono", "telefono", "tel", "celular", "movil", "telefono tutor"],
  },
  {
    key: "tutor_correo", label: "Correo del tutor", group: "tutor",
    description: "Identifica a un tutor ya registrado.",
    example: "maria@example.com",
    synonyms: ["tutor_correo", "correo", "email", "e-mail", "correo electronico", "correo tutor"],
  },
  {
    key: "tutor_dui", label: "DUI del tutor", group: "tutor",
    description: "Identifica a un tutor ya registrado (recomendado para hermanos).",
    example: "01234567-8",
    synonyms: ["tutor_dui", "dui", "documento", "dui tutor", "documento de identidad"],
  },
];

export const FIELD_BY_KEY = Object.fromEntries(IMPORT_FIELDS.map((field) => [field.key, field])) as Record<ImportField, FieldDef>;

export type Mapping = Record<ImportField, number | null>;

export interface ParsedFile {
  name: string;
  delimiter: string;
  rows: string[][];
  encodingFixed: boolean;
}

export function normalizeHeader(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
}

// Excel en español suele guardar en Windows-1252: si UTF-8 deja caracteres de
// reemplazo, se reintenta con esa codificación para no mostrar "LÃ³pez".
export async function readFileText(file: File): Promise<{ text: string; encodingFixed: boolean }> {
  const buffer = await file.arrayBuffer();
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  if (!utf8.includes("�")) return { text: utf8, encodingFixed: false };
  return { text: new TextDecoder("windows-1252").decode(buffer), encodingFixed: true };
}

function detectDelimiter(firstLine: string): string {
  const candidates = [",", ";", "\t"];
  return candidates.reduce((best, candidate) =>
    firstLine.split(candidate).length > firstLine.split(best).length ? candidate : best, ",");
}

// Parser RFC 4180 (comillas, comillas escapadas y saltos de línea dentro de
// comillas). Las filas totalmente vacías se descartan.
export function parseCsv(text: string): { rows: string[][]; delimiter: string } {
  const clean = text.replace(/^﻿/, "");
  const delimiter = detectDelimiter(clean.split(/\r?\n/, 1)[0] ?? "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i += 1) {
    const char = clean[i];
    if (quoted) {
      if (char === '"' && clean[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === delimiter) { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && clean[i + 1] === "\n") i += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return {
    delimiter,
    rows: rows.map((r) => r.map((value) => value.trim())).filter((r) => r.some((value) => value !== "")),
  };
}

export function autoMap(headers: string[]): Mapping {
  const normalized = headers.map(normalizeHeader);
  const used = new Set<number>();
  const mapping = {} as Mapping;
  for (const field of IMPORT_FIELDS) {
    const synonyms = field.synonyms.map(normalizeHeader);
    let index = normalized.findIndex((header, i) => !used.has(i) && synonyms.includes(header));
    if (index < 0) index = normalized.findIndex((header, i) => !used.has(i) && synonyms.some((s) => s.length > 3 && header.includes(s)));
    mapping[field.key] = index >= 0 ? index : null;
    if (index >= 0) used.add(index);
  }
  return mapping;
}

export function looksLikeHeader(row: string[]): boolean {
  const mapping = autoMap(row);
  return Object.values(mapping).filter((value) => value !== null).length >= 1 && mapping.matricula !== null;
}

// Devuelve AAAA-MM-DD, o null si no se reconoce. Vacío -> "".
export function normalizeDate(value: string): string | null {
  const text = value.trim();
  if (!text) return "";
  let year: number, month: number, day: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (iso) [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (local) [day, month, year] = [Number(local[1]), Number(local[2]), Number(local[3])];
  else return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  if (date.getTime() > Date.now()) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export type RowValues = Record<ImportField, string>;

export function rowIssues(values: RowValues, duplicate: boolean): Partial<Record<ImportField, string>> {
  const issues: Partial<Record<ImportField, string>> = {};
  if (!values.matricula) issues.matricula = "Falta la matrícula.";
  else if (duplicate) issues.matricula = "Matrícula repetida en el archivo.";
  if (values.fecha_nacimiento && normalizeDate(values.fecha_nacimiento) === null) {
    issues.fecha_nacimiento = "Fecha no válida (usa DD/MM/AAAA).";
  }
  if (values.tutor_correo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.tutor_correo)) {
    issues.tutor_correo = "Correo no válido.";
  }
  for (const field of IMPORT_FIELDS) {
    if (values[field.key].length > 150) issues[field.key] = "Máximo 150 caracteres.";
  }
  return issues;
}

function csvCell(value: string): string {
  const flat = value.replace(/[\r\n]+/g, " ");
  return /[",]/.test(flat) ? `"${flat.replace(/"/g, '""')}"` : flat;
}

// CSV canónico que entiende el backend: solo las columnas mapeadas, fechas en
// ISO y una línea por alumno (línea N del CSV = fila rows[N - 2]).
export function buildCanonicalCsv(rows: RowValues[], fields: ImportField[]): string {
  const lines = [fields.join(",")];
  for (const row of rows) {
    lines.push(fields.map((field) => csvCell(field === "fecha_nacimiento" ? normalizeDate(row[field]) ?? row[field] : row[field])).join(","));
  }
  return `${lines.join("\n")}\n`;
}
