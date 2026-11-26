export type AttendanceStatus = "present" | "absent" | "late" | "justified";

export const ATTENDANCE_STATUSES: AttendanceStatus[] = [
  "present",
  "absent",
  "late",
  "justified",
];

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  present: "Presente",
  absent: "Ausente",
  late: "Tardanza",
  justified: "Justificada",
};

export const ATTENDANCE_STATUS_CLASSES: Record<AttendanceStatus, string> = {
  present: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  absent: "bg-red-50 text-red-800 ring-red-200",
  late: "bg-amber-50 text-amber-900 ring-amber-200",
  justified: "bg-brand-50 text-brand-700 ring-brand-200",
};

export interface RosterStudent {
  student_id: string;
  display_name: string | null;
  status: AttendanceStatus | null;
  justification: string | null;
}

export interface AttendanceForDate {
  session_id: string | null;
  course_id: string;
  session_date: string;
  students: RosterStudent[];
}

export interface StudentAttendanceHistoryItem {
  session_id: string;
  course_id: string;
  session_date: string;
  status: AttendanceStatus;
  justification: string | null;
  recorded_at: string;
}
