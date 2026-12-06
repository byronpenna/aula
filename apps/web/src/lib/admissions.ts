import axios from "axios";
import { ApiError, apiClient } from "./apiClient";

// Formulario "Solicitud de matrícula" del colegio (Matrícula 2027 - CCFL). Los
// códigos coinciden con apps/api/app/modules/admissions/schemas.py; las etiquetas
// son las del formulario impreso.

export type EntryType = "new" | "returning" | "reentry";
export type Grade = "first" | "second" | "third";
export type Program =
  | "general_software"
  | "general_communications"
  | "general_graphic_design"
  | "general_applied_math"
  | "general_tourism"
  | "general_languages"
  | "general_power_bi"
  | "general_no_diploma"
  | "technical_autotronics"
  | "technical_health"
  | "technical_agroindustrial"
  | "technical_management";
export type ApplicationStatus = "pending_review" | "approved" | "rejected";
export type HowHeard = "referral" | "social" | "visit" | "expotecnia" | "open_house" | "other";

export const ENTRY_TYPE_LABELS: Record<EntryType, string> = {
  new: "Nuevo ingreso",
  returning: "Antiguo ingreso",
  reentry: "Reingreso",
};

export const GRADE_LABELS: Record<Grade, string> = {
  first: "Primer año",
  second: "Segundo año",
  third: "Tercer año",
};

export const PROGRAM_GROUPS: { title: string; items: [Program, string][] }[] = [
  {
    title: "Bachillerato General con Diplomado en",
    items: [
      ["general_software", "Desarrollo de Software"],
      ["general_communications", "Comunicaciones"],
      ["general_graphic_design", "Diseño Gráfico y Marketing Digital"],
      ["general_applied_math", "Matemáticas Aplicadas a la Ingeniería"],
      ["general_tourism", "Gestión Turística y Gastronomía"],
      ["general_languages", "Idiomas"],
      ["general_power_bi", "Power BI y Análisis de Datos"],
    ],
  },
  {
    title: "Bachillerato General",
    items: [["general_no_diploma", "Bachillerato General sin diplomado"]],
  },
  {
    title: "Bachillerato Técnico Vocacional en",
    items: [
      ["technical_autotronics", "Autotrónica"],
      ["technical_health", "Salud y Bienestar Social"],
      ["technical_agroindustrial", "Procesos Agroindustriales"],
      ["technical_management", "Gestión Organizacional"],
    ],
  },
];

export const PROGRAM_LABELS = Object.fromEntries(
  PROGRAM_GROUPS.flatMap((group) =>
    group.items.map(([code, label]) => [
      code,
      group.title.endsWith(" en") ? `${group.title.replace(/ en$/, "")}: ${label}` : label,
    ]),
  ),
) as Record<Program, string>;

/** Solo el nombre del programa, sin el tipo de bachillerato (para tablas). */
export const PROGRAM_SHORT_LABELS = Object.fromEntries(
  PROGRAM_GROUPS.flatMap((group) => group.items),
) as Record<Program, string>;

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  pending_review: "Pendiente de revisión",
  approved: "Aprobada",
  rejected: "Rechazada",
};

export const STATUS_CLASSES: Record<ApplicationStatus, string> = {
  pending_review: "bg-amber-50 text-amber-900 ring-amber-200",
  approved: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  rejected: "bg-red-50 text-red-800 ring-red-200",
};

export const HOW_HEARD_LABELS: Record<HowHeard, string> = {
  referral: "Recomendación",
  social: "Redes sociales",
  visit: "Visita",
  expotecnia: "Expotecnia",
  open_house: "Open House",
  other: "Otro",
};

export interface ParentData {
  full_name: string;
  dui: string;
  address: string;
  phone: string;
  workplace: string;
  occupation: string;
}

export interface AuthorizedPerson {
  full_name: string;
  relationship: string;
  dui: string;
}

export interface AdmissionForm {
  entry_type: EntryType | "";
  student: {
    first_names: string;
    last_names: string;
    nie: string;
    dui: string;
    birth_date: string;
    nationality: string;
    sex: "M" | "F" | "";
    phone: string;
    email: string;
  };
  residence: {
    address: string;
    department: string;
    municipality: string;
    district: string;
    zone: "urban" | "rural" | "";
    transport: "own" | "public" | "family" | "other" | "";
    transport_other: string;
    previous_school: string;
    last_grade_passed: string;
    current_grade_section: string;
  };
  academic: { grade: Grade | ""; program: Program | "" };
  health: { conditions: string; medications: string; support_needs: string };
  family: {
    father: ParentData;
    mother: ParentData;
    lives_with: "both" | "father" | "mother" | "other" | "";
    lives_with_other: string;
    economic_dependent_of: string;
    household_members: string;
    student_works: boolean | null;
    student_has_children: boolean | null;
  };
  guardian: {
    who: "father" | "mother" | "other" | "";
    full_name: string;
    dui: string;
    relationship: string;
    address: string;
    phone: string;
    whatsapp: boolean | null;
    alt_phone: string;
    email: string;
    work_and_occupation: string;
  };
  emergency: {
    contact_name: string;
    relationship: string;
    phone: string;
    authorized_pickups: AuthorizedPerson[];
  };
  declaration: { accepted: boolean; guardian_signature_name: string; student_signature_name: string };
  how_heard: HowHeard | "";
}

export interface SchoolUse {
  enrollment_date: string;
  file_number: string;
  assigned_section: string;
  shift: string;
  documentation: "complete" | "pending" | "";
  pending_documents: string;
  documents_due_date: string;
}

const emptyParent = (): ParentData => ({
  full_name: "",
  dui: "",
  address: "",
  phone: "",
  workplace: "",
  occupation: "",
});

export function emptyForm(): AdmissionForm {
  return {
    entry_type: "",
    student: {
      first_names: "",
      last_names: "",
      nie: "",
      dui: "",
      birth_date: "",
      nationality: "Salvadoreña",
      sex: "",
      phone: "",
      email: "",
    },
    residence: {
      address: "",
      department: "",
      municipality: "",
      district: "",
      zone: "",
      transport: "",
      transport_other: "",
      previous_school: "",
      last_grade_passed: "",
      current_grade_section: "",
    },
    academic: { grade: "", program: "" },
    health: { conditions: "", medications: "", support_needs: "" },
    family: {
      father: emptyParent(),
      mother: emptyParent(),
      lives_with: "",
      lives_with_other: "",
      economic_dependent_of: "",
      household_members: "",
      student_works: null,
      student_has_children: null,
    },
    guardian: {
      who: "",
      full_name: "",
      dui: "",
      relationship: "",
      address: "",
      phone: "",
      whatsapp: null,
      alt_phone: "",
      email: "",
      work_and_occupation: "",
    },
    emergency: {
      contact_name: "",
      relationship: "",
      phone: "",
      authorized_pickups: [
        { full_name: "", relationship: "", dui: "" },
        { full_name: "", relationship: "", dui: "" },
      ],
    },
    declaration: { accepted: false, guardian_signature_name: "", student_signature_name: "" },
    how_heard: "",
  };
}

export function emptySchoolUse(): SchoolUse {
  return {
    enrollment_date: "",
    file_number: "",
    assigned_section: "",
    shift: "",
    documentation: "",
    pending_documents: "",
    documents_due_date: "",
  };
}

/** Rellena con vacíos lo que el servidor devuelve como null, para inputs controlados. */
export function formFromServer(data: Record<string, unknown>): AdmissionForm {
  const merged = deepFill(emptyForm(), data) as AdmissionForm;
  const pickups = merged.emergency.authorized_pickups;
  while (pickups.length < 2) pickups.push({ full_name: "", relationship: "", dui: "" });
  return merged;
}

export function schoolUseFromServer(data: Record<string, unknown>): SchoolUse {
  return deepFill(emptySchoolUse(), data) as SchoolUse;
}

function deepFill(template: unknown, value: unknown): unknown {
  if (Array.isArray(template)) {
    if (!Array.isArray(value)) return template;
    const itemTemplate = template[0];
    return value.map((item) => (itemTemplate ? deepFill(itemTemplate, item) : item));
  }
  if (template && typeof template === "object") {
    const source = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(template as Record<string, unknown>).map(([key, tpl]) => [
        key,
        deepFill(tpl, source[key]),
      ]),
    );
  }
  if (value === null || value === undefined) return template;
  if (typeof template === "string" && typeof value === "number") return String(value);
  return value;
}

/** Convierte el estado del formulario al cuerpo que valida la API: "" → null. */
export function toPayload(form: AdmissionForm): unknown {
  const clean = (value: unknown): unknown => {
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed === "" ? null : trimmed;
    }
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clean(v)]));
    }
    return value;
  };
  const body = clean(form) as Record<string, any>;
  body.family.household_members = form.family.household_members.trim()
    ? Number(form.family.household_members)
    : null;
  body.emergency.authorized_pickups = form.emergency.authorized_pickups
    .filter((person) => person.full_name.trim())
    .map(clean);
  return body;
}

export function schoolUseToPayload(value: SchoolUse): unknown {
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, v.trim() === "" ? null : v.trim()]),
  );
}

/** Campos obligatorios: los mismos que exige la API, con mensajes en español. */
export function validateForm(form: AdmissionForm): Record<string, string> {
  const errors: Record<string, string> = {};
  const required: [string, string, string][] = [
    ["entry_type", form.entry_type, "Selecciona el tipo de ingreso."],
    ["student.first_names", form.student.first_names, "Escribe los nombres del estudiante."],
    ["student.last_names", form.student.last_names, "Escribe los apellidos del estudiante."],
    ["student.birth_date", form.student.birth_date, "Indica la fecha de nacimiento."],
    ["student.sex", form.student.sex, "Selecciona el sexo."],
    ["academic.grade", form.academic.grade, "Selecciona el grado solicitado."],
    ["academic.program", form.academic.program, "Selecciona una opción académica."],
    ["guardian.who", form.guardian.who, "Indica quién es el representante."],
    ["guardian.full_name", form.guardian.full_name, "Escribe el nombre del representante."],
    ["guardian.phone", form.guardian.phone, "Escribe el celular principal."],
    [
      "declaration.guardian_signature_name",
      form.declaration.guardian_signature_name,
      "Escribe el nombre del representante que firma.",
    ],
  ];
  for (const [key, value, message] of required) {
    if (!String(value).trim()) errors[key] = message;
  }
  const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  if (form.student.email.trim() && !emailPattern.test(form.student.email.trim())) {
    errors["student.email"] = "Revisa el correo electrónico.";
  }
  if (form.guardian.email.trim() && !emailPattern.test(form.guardian.email.trim())) {
    errors["guardian.email"] = "Revisa el correo electrónico.";
  }
  if (!form.declaration.accepted) {
    errors["declaration.accepted"] = "Debes aceptar la declaración para enviar la solicitud.";
  }
  return errors;
}

// ---- API ----

export interface AdmissionSummary {
  id: string;
  school_year: number;
  folio: number;
  source: "internal" | "public";
  status: ApplicationStatus;
  student_first_names: string;
  student_last_names: string;
  entry_type: EntryType;
  grade: Grade;
  program: Program;
  guardian_name: string;
  guardian_phone: string;
  created_at: string;
  reviewed_at: string | null;
}

export interface AdmissionDetail extends AdmissionSummary {
  form: Record<string, unknown>;
  school_use: Record<string, unknown>;
  link_label: string | null;
  created_by_name: string | null;
  reviewed_by_name: string | null;
  review_notes: string | null;
}

export interface AdmissionLink {
  id: string;
  token: string;
  label: string;
  school_year: number;
  expires_at: string | null;
  status: "active" | "revoked";
  created_at: string;
  submissions: number;
}

export function folioLabel(folio: number) {
  return String(folio).padStart(4, "0");
}

export function publicAdmissionUrl(token: string) {
  return `${window.location.origin}/matricula/${token}`;
}

/** Año lectivo que se está matriculando: el siguiente a partir de octubre. */
export function defaultSchoolYear(today = new Date()) {
  return today.getMonth() >= 9 ? today.getFullYear() + 1 : today.getFullYear();
}

// El formulario público va sin token ni X-School-Id, a /public/... (fuera de
// /api/v1, ruta sin autorizador en API Gateway).
const publicClient = axios.create({
  baseURL: (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000/api/v1").replace(
    /\/api\/v1\/?$/,
    "",
  ),
});

function toApiError(error: any): never {
  const data = error?.response?.data?.error;
  if (data) throw new ApiError(error.response.status, data.code, data.message, data.details);
  if (!error?.response) throw new ApiError(0, "OFFLINE", "Sin conexión con el servidor.");
  throw new ApiError(error.response.status, "ERROR", "Ocurrió un error inesperado.");
}

export async function fetchPublicLink(token: string) {
  try {
    return (await publicClient.get<{ school_name: string; school_year: number }>(
      `/public/admissions/${encodeURIComponent(token)}`,
    )).data;
  } catch (error) {
    toApiError(error);
  }
}

export async function submitPublicAdmission(token: string, form: AdmissionForm) {
  try {
    return (await publicClient.post<{ folio: number; school_year: number }>(
      `/public/admissions/${encodeURIComponent(token)}`,
      toPayload(form),
    )).data;
  } catch (error) {
    toApiError(error);
  }
}

export const admissionsApi = {
  list: async (params: { status?: string; q?: string; school_year?: number }) =>
    (await apiClient.get<AdmissionSummary[]>("/admissions/applications", { params })).data,
  get: async (id: string) =>
    (await apiClient.get<AdmissionDetail>(`/admissions/applications/${id}`)).data,
  createInternal: async (schoolYear: number, form: AdmissionForm, schoolUse: SchoolUse) =>
    (await apiClient.post<AdmissionDetail>("/admissions/applications", {
      school_year: schoolYear,
      form: toPayload(form),
      school_use: schoolUseToPayload(schoolUse),
    })).data,
  update: async (id: string, form: AdmissionForm, schoolUse: SchoolUse) =>
    (await apiClient.put<AdmissionDetail>(`/admissions/applications/${id}`, {
      form: toPayload(form),
      school_use: schoolUseToPayload(schoolUse),
    })).data,
  approve: async (id: string, schoolUse: SchoolUse, notes: string) =>
    (await apiClient.post<AdmissionDetail>(`/admissions/applications/${id}/approve`, {
      school_use: schoolUseToPayload(schoolUse),
      notes: notes.trim() || null,
    })).data,
  reject: async (id: string, notes: string) =>
    (await apiClient.post<AdmissionDetail>(`/admissions/applications/${id}/reject`, { notes })).data,
  links: async () => (await apiClient.get<AdmissionLink[]>("/admissions/links")).data,
  createLink: async (label: string, schoolYear: number, expiresAt: string | null) =>
    (await apiClient.post<AdmissionLink>("/admissions/links", {
      label,
      school_year: schoolYear,
      expires_at: expiresAt,
    })).data,
  revokeLink: async (id: string) =>
    (await apiClient.post<AdmissionLink>(`/admissions/links/${id}/revoke`)).data,
};
