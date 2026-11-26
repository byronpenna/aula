export type ConductSeverity = "minor" | "moderate" | "severe";
export type ConductStatus = "open" | "resolved" | "voided";

export const SEVERITIES: ConductSeverity[] = ["minor", "moderate", "severe"];

export const SEVERITY_LABELS: Record<ConductSeverity, string> = {
  minor: "Leve",
  moderate: "Media",
  severe: "Grave",
};

export const SEVERITY_PLURAL: Record<ConductSeverity, string> = {
  minor: "Faltas leves",
  moderate: "Faltas medias",
  severe: "Faltas graves",
};

export const SEVERITY_CLASSES: Record<ConductSeverity, string> = {
  minor: "bg-amber-50 text-amber-900 ring-amber-200",
  moderate: "bg-orange-50 text-orange-900 ring-orange-200",
  severe: "bg-red-50 text-red-800 ring-red-200",
};

export const STATUS_LABELS: Record<ConductStatus, string> = {
  open: "Abierto",
  resolved: "Resuelto",
  voided: "Anulado",
};

export interface ConductCode {
  id: string;
  code: string;
  severity: ConductSeverity;
  title: string;
  description: string | null;
  sort_order: number;
  status: "active" | "archived";
  system_key: string | null;
}

export interface ConductMeasure {
  id: string;
  name: string;
  description: string | null;
  sort_order: number;
  status: "active" | "archived";
}

export interface ConductReport {
  id: string;
  student_id: string;
  student_name: string | null;
  code_id: string;
  code_label: string;
  severity: ConductSeverity;
  course_id: string | null;
  course_name: string | null;
  occurred_on: string;
  description: string | null;
  source: "manual" | "automatic";
  status: ConductStatus;
  reported_by_name: string | null;
  escalated_into_id: string | null;
  measure_id: string | null;
  measure_name: string | null;
  resolution_notes: string | null;
  resolved_at: string | null;
  void_reason: string | null;
  voided_at: string | null;
  created_at: string;
}

export interface StudentConduct {
  counts: Record<ConductSeverity, number>;
  reports: ConductReport[];
}

export interface ConductReportCreated {
  report: ConductReport;
  escalations: ConductReport[];
}

export interface ConductReportPage {
  items: ConductReport[];
  total: number;
  page: number;
  page_size: number;
}

export function todayIso(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}
