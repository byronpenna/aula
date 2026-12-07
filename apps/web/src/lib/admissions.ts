import axios from "axios";
import { ApiError, apiClient } from "./apiClient";

// Formulario "Solicitud de matrícula" del colegio (Matrícula 2027 - CCFL). Los
// códigos coinciden con apps/api/app/modules/admissions/schemas.py; las etiquetas
// son las del formulario impreso.

export type EntryType = "new" | "returning" | "reentry";
export type Grade = "first" | "second" | "third";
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

// ---- Catálogo de bachilleratos ----
// Configurable por colegio (Administración > Matrícula > Bachilleratos; API
// /admissions/catalog). Un tipo con `option_label` ("Diplomado", "Especialidad")
// exige elegir una de sus opciones; sin `option_label` se elige solo.

export interface CatalogProgram {
  id?: string;
  code: string;
  name: string;
  sort_order?: number;
  /** Solo en el catálogo interno; el público ya viene filtrado a lo activo. */
  active?: boolean;
}

export interface CatalogTrack {
  id?: string;
  code: string;
  name: string;
  option_label: string | null;
  sort_order?: number;
  active?: boolean;
  programs: CatalogProgram[];
}

/** Nombres para mostrar el bachillerato elegido en una ficha. Si el código ya no
 * está en el catálogo (no debería: nada se borra), se muestra el código. */
export function academicLabels(
  catalog: CatalogTrack[] | undefined,
  track: string,
  program: string | null | undefined,
) {
  const found = catalog?.find((item) => item.code === track);
  const option = program ? found?.programs.find((item) => item.code === program) : undefined;
  return {
    track: found?.name ?? track,
    program: program ? (option?.name ?? program) : null,
    optionLabel: found?.option_label ?? null,
  };
}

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
  academic: { grade: Grade | ""; track: string; program: string };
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
    academic: { grade: "", track: "", program: "" },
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
export function validateForm(
  form: AdmissionForm,
  catalog: CatalogTrack[] | undefined,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const required: [string, string, string][] = [
    ["entry_type", form.entry_type, "Seleccione el tipo de ingreso."],
    ["student.first_names", form.student.first_names, "Escriba los nombres del estudiante."],
    ["student.last_names", form.student.last_names, "Escriba los apellidos del estudiante."],
    ["student.birth_date", form.student.birth_date, "Indique la fecha de nacimiento."],
    ["student.sex", form.student.sex, "Seleccione el sexo."],
    ["academic.grade", form.academic.grade, "Seleccione el grado solicitado."],
    ["academic.track", form.academic.track, "Seleccione el tipo de bachillerato."],
    ["guardian.who", form.guardian.who, "Indique quién es el representante."],
    ["guardian.full_name", form.guardian.full_name, "Escriba el nombre del representante."],
    ["guardian.phone", form.guardian.phone, "Escriba el celular principal."],
    [
      "declaration.guardian_signature_name",
      form.declaration.guardian_signature_name,
      "Escriba el nombre del representante que firma.",
    ],
  ];
  for (const [key, value, message] of required) {
    if (!String(value).trim()) errors[key] = message;
  }
  const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  if (form.student.email.trim() && !emailPattern.test(form.student.email.trim())) {
    errors["student.email"] = "Revise el correo electrónico.";
  }
  if (form.guardian.email.trim() && !emailPattern.test(form.guardian.email.trim())) {
    errors["guardian.email"] = "Revise el correo electrónico.";
  }
  const track = catalog?.find((item) => item.code === form.academic.track);
  if (track?.option_label && !form.academic.program) {
    errors["academic.program"] = `Seleccione ${track.option_label.toLowerCase()}.`;
  }
  if (!form.declaration.accepted) {
    errors["declaration.accepted"] = "Debe aceptar la declaración para enviar la solicitud.";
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
  track: string;
  program: string | null;
  guardian_name: string;
  guardian_phone: string;
  created_at: string;
  reviewed_at: string | null;
}

export interface RecordStudent {
  id: string;
  created: boolean;
  student_number: string;
  full_name: string;
  birth_date: string | null;
  track_name: string | null;
  option_label: string | null;
  program_name: string | null;
}

export interface RecordGuardian {
  id: string;
  created: boolean;
  full_name: string;
  phone: string | null;
  national_id: string | null;
  email: string | null;
  relationship: string | null;
}

// ---- Inscripción y pago de la matrícula ----

export type PaymentMethod = "cash" | "card";

/** Datos que se capturan al aprobar: sección, plan de pagos y cobro de la matrícula. */
export interface EnrollmentDraft {
  section_id: string;
  payment_plan_id: string;
  method: PaymentMethod;
  amount_tendered: string;
  authorization_number: string;
  paid_at: string;
}

export function emptyEnrollment(): EnrollmentDraft {
  return {
    section_id: "",
    payment_plan_id: "",
    method: "cash",
    amount_tendered: "",
    authorization_number: "",
    paid_at: new Date().toLocaleDateString("en-CA"),
  };
}

export interface EnrollmentPlanOption {
  id: string;
  name: string;
  total_amount: string;
  installments: number;
  enrollment_fee: string;
  enrollment_due_date: string;
}

export interface EnrollmentOptions {
  school_year: number;
  academic_year_id: string | null;
  academic_year_label: string | null;
  year_open: boolean;
  sections: { id: string; name: string; grade_level_name: string | null }[];
  plans: EnrollmentPlanOption[];
  default_plan_id: string | null;
}

/** Errores por campo; vacío si se puede enviar. */
export function validateEnrollment(
  value: EnrollmentDraft,
  options: EnrollmentOptions | undefined,
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!value.section_id) errors.section_id = "Elija la sección.";
  const plan = options?.plans.find((p) => p.id === value.payment_plan_id);
  if (!plan) errors.payment_plan_id = "Elija el plan de pagos.";
  if (value.method === "card" && !value.authorization_number.trim()) {
    errors.authorization_number = "Anote el número de autorización del voucher.";
  }
  if (value.method === "cash") {
    const tendered = Number(value.amount_tendered);
    if (!value.amount_tendered.trim() || Number.isNaN(tendered)) {
      errors.amount_tendered = "Anote con cuánto pagó.";
    } else if (plan && tendered < Number(plan.enrollment_fee)) {
      errors.amount_tendered = `Es menos que la matrícula (${money(plan.enrollment_fee)}).`;
    }
  }
  return errors;
}

export function enrollmentToPayload(value: EnrollmentDraft) {
  return {
    section_id: value.section_id,
    payment_plan_id: value.payment_plan_id,
    payment: {
      method: value.method,
      amount_tendered: value.method === "cash" ? value.amount_tendered.trim() : null,
      authorization_number: value.method === "card" ? value.authorization_number.trim() : null,
      paid_at: value.paid_at || null,
    },
  };
}

const moneyFormat = new Intl.NumberFormat("es-SV", { style: "currency", currency: "USD" });

export function money(value: string | number | null | undefined) {
  return value === null || value === undefined || value === "" ? "" : moneyFormat.format(Number(value));
}

export interface RecordEnrollment {
  academic_year_label: string | null;
  section_name: string | null;
  grade_level_name: string | null;
  plan_name: string | null;
  enrollment_fee: string | null;
  enrollment_due_date: string | null;
  payment: {
    method: PaymentMethod;
    amount_total: string;
    amount_tendered: string | null;
    change_given: string | null;
    authorization_number: string | null;
    paid_at: string;
  } | null;
}

/** Vista previa de lo que hará la aprobación (no escribe nada). */
export interface ApprovalPreview {
  student: Omit<RecordStudent, "id" | "created"> & {
    action: "create" | "link";
    id: string | null;
    /** Sección donde ya está inscrito ese año (alumno existente). */
    current_section_id: string | null;
    current_section: string | null;
  };
  guardian:
    | (Omit<RecordGuardian, "id" | "created" | "relationship"> & {
        action: "create" | "reuse";
        id: string | null;
        relationship: string;
        fills: string[];
        link_exists: boolean;
      })
    | null;
  blocking_error: string | null;
}

export interface AdmissionDetail extends AdmissionSummary {
  form: Record<string, unknown>;
  school_use: Record<string, unknown>;
  link_label: string | null;
  /** Alumno de Administración > Alumnos creado o vinculado al aprobar. */
  student_profile_id: string | null;
  /** Tutor (representante de la sección 06) creado o vinculado al aprobar. */
  guardian_profile_id: string | null;
  /** Registros que dejó la aprobación; null mientras no está aprobada. */
  records: {
    student: RecordStudent | null;
    guardian: RecordGuardian | null;
    /** Inscripción, plan de pagos y cobro de la matrícula. */
    enrollment: RecordEnrollment | null;
  } | null;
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
  payment_plan_id: string | null;
  payment_plan_name: string | null;
  /** Cuota de matrícula que se le anuncia a la familia. */
  enrollment_fee: string | null;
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
    return (await publicClient.get<{
      school_name: string;
      school_year: number;
      catalog: CatalogTrack[];
      enrollment_fee: string | null;
    }>(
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
  createInternal: async (
    schoolYear: number,
    form: AdmissionForm,
    schoolUse: SchoolUse,
    enrollment: EnrollmentDraft,
  ) =>
    (await apiClient.post<AdmissionDetail>("/admissions/applications", {
      school_year: schoolYear,
      form: toPayload(form),
      school_use: schoolUseToPayload(schoolUse),
      enrollment: enrollmentToPayload(enrollment),
    })).data,
  update: async (id: string, form: AdmissionForm, schoolUse: SchoolUse) =>
    (await apiClient.put<AdmissionDetail>(`/admissions/applications/${id}`, {
      form: toPayload(form),
      school_use: schoolUseToPayload(schoolUse),
    })).data,
  approve: async (id: string, schoolUse: SchoolUse, notes: string, enrollment: EnrollmentDraft) =>
    (await apiClient.post<AdmissionDetail>(`/admissions/applications/${id}/approve`, {
      school_use: schoolUseToPayload(schoolUse),
      notes: notes.trim() || null,
      enrollment: enrollmentToPayload(enrollment),
    })).data,
  enrollmentOptions: async (schoolYear: number) =>
    (await apiClient.get<EnrollmentOptions>("/admissions/enrollment-options", {
      params: { school_year: schoolYear },
    })).data,
  approvalPreview: async (id: string, form: AdmissionForm, schoolUse: SchoolUse) =>
    (await apiClient.post<ApprovalPreview>(`/admissions/applications/${id}/approval-preview`, {
      form: toPayload(form),
      school_use: schoolUseToPayload(schoolUse),
    })).data,
  addStudent: async (id: string) =>
    (await apiClient.post<AdmissionDetail>(`/admissions/applications/${id}/student`)).data,
  reject: async (id: string, notes: string) =>
    (await apiClient.post<AdmissionDetail>(`/admissions/applications/${id}/reject`, { notes })).data,
  links: async () => (await apiClient.get<AdmissionLink[]>("/admissions/links")).data,
  createLink: async (
    label: string,
    schoolYear: number,
    expiresAt: string | null,
    paymentPlanId: string | null = null,
  ) =>
    (await apiClient.post<AdmissionLink>("/admissions/links", {
      label,
      school_year: schoolYear,
      expires_at: expiresAt,
      payment_plan_id: paymentPlanId,
    })).data,
  revokeLink: async (id: string) =>
    (await apiClient.post<AdmissionLink>(`/admissions/links/${id}/revoke`)).data,
  catalog: async () => (await apiClient.get<CatalogTrack[]>("/admissions/catalog")).data,
  createTrack: async (name: string, optionLabel: string | null) =>
    (await apiClient.post<CatalogTrack[]>("/admissions/catalog/tracks", {
      name,
      option_label: optionLabel,
    })).data,
  updateTrack: async (
    id: string,
    changes: { name?: string; option_label?: string; clear_option_label?: boolean; active?: boolean; sort_order?: number },
  ) => (await apiClient.patch<CatalogTrack[]>(`/admissions/catalog/tracks/${id}`, changes)).data,
  createProgram: async (trackId: string, name: string) =>
    (await apiClient.post<CatalogTrack[]>(`/admissions/catalog/tracks/${trackId}/programs`, { name })).data,
  updateProgram: async (id: string, changes: { name?: string; active?: boolean; sort_order?: number }) =>
    (await apiClient.patch<CatalogTrack[]>(`/admissions/catalog/programs/${id}`, changes)).data,
};
