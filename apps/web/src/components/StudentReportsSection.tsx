import { DatePicker } from "./DatePicker";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState, LoadingState } from "./States";
import { useAuth } from "../context/AuthContext";
import { apiClient, ApiError } from "../lib/apiClient";
import { formatDateOnly } from "../lib/dates";
import {
  ATTENDANCE_STATUS_CLASSES,
  ATTENDANCE_STATUS_LABELS,
  type StudentAttendanceHistoryItem,
} from "../lib/attendance";

interface Activity {
  active_seconds: number;
  reading_seconds: number;
  books: { book_id: string; title: string; reading_seconds: number }[];
}

type DeliveryStatus = "on_time" | "late" | "overdue" | "pending";

interface AcademicReport {
  grades: {
    id: string;
    course_id: string;
    course_name: string;
    period: string | null;
    item: string;
    kind: "criterion" | "evaluation";
    score: string;
    max_score: string;
  }[];
  deliveries: {
    id: string;
    course_name: string;
    title: string;
    due_at: string;
    submitted_at: string | null;
    status: DeliveryStatus;
  }[];
}

const deliveryStatus: Record<DeliveryStatus, { label: string; color: string }> = {
  on_time: { label: "A tiempo", color: "bg-emerald-50 text-emerald-800" },
  late: { label: "Con retraso", color: "bg-amber-50 text-amber-900" },
  overdue: { label: "Vencida", color: "bg-red-50 text-red-800" },
  pending: { label: "Pendiente", color: "bg-slate-100 text-slate-700" },
};

const inputClass = "focus-ring mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";
const cellClass = "px-3 py-2 text-left";
const timestamp = new Intl.DateTimeFormat("es-SV", {
  timeZone: "UTC", dateStyle: "short", timeStyle: "short",
});
const scoreFormat = new Intl.NumberFormat("es-SV", { maximumFractionDigits: 2 });

function defaultRange() {
  const now = new Date();
  const through_date = now.toISOString().slice(0, 10);
  now.setUTCDate(now.getUTCDate() - 29);
  return { from_date: now.toISOString().slice(0, 10), through_date };
}

function duration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours) return `${hours} h ${minutes} min`;
  if (minutes) return `${minutes} min`;
  return `${seconds} s`;
}

export function StudentReportsSection({ studentId }: { studentId: string }) {
  const { activeSchoolId, me } = useAuth();
  if (!activeSchoolId || !me) return null;
  return (
    <StudentReport
      key={`${activeSchoolId}:${me.id}:${studentId}`}
      schoolId={activeSchoolId}
      userId={me.id}
      studentId={studentId}
    />
  );
}

function StudentReport({
  schoolId, userId, studentId,
}: { schoolId: string; userId: string; studentId: string }) {
  const [dates, setDates] = useState(defaultRange);
  const [filters, setFilters] = useState(dates);
  const [validation, setValidation] = useState("");
  const queryScope = ["reports", schoolId, userId, studentId];
  const params = { ...filters, school_id: schoolId };
  const activity = useQuery({
    queryKey: [...queryScope, "activity", filters],
    queryFn: async ({ signal }) =>
      (await apiClient.get<Activity>(`/students/${studentId}/activity`, { signal, params })).data,
  });
  const academic = useQuery({
    queryKey: [...queryScope, "academic", filters],
    queryFn: async ({ signal }) =>
      (await apiClient.get<AcademicReport>(`/reports/students/${studentId}/academic`, { signal, params })).data,
  });
  // El historial de asistencia no toma rango de fechas en el backend (siempre
  // trae todo): se filtra acá al rango ya elegido para esta ficha, mismo
  // criterio visual que el resto de esta sección.
  const attendance = useQuery({
    queryKey: [...queryScope, "attendance"],
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<StudentAttendanceHistoryItem[]>(
          `/students/${studentId}/attendance`,
          { signal },
        )
      ).data,
  });
  if (academic.error instanceof ApiError && [403, 404].includes(academic.error.status)) {
    return null;
  }

  return (
    <section className="space-y-4" aria-labelledby="student-report-heading">
      <h2 id="student-report-heading" className="font-display text-xl font-semibold text-brand-900">
        Reporte del alumno
      </h2>
      <form
        className="space-y-3 rounded-xl border border-brand-100 bg-white p-4"
        onSubmit={(event) => {
          event.preventDefault();
          const days = (Date.parse(dates.through_date) - Date.parse(dates.from_date)) / 86400000;
          if (!Number.isFinite(days) || days < 0 || days >= 366) {
            setValidation("Selecciona un rango de entre 1 y 366 días.");
            return;
          }
          setValidation("");
          setFilters(dates);
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">
            Desde
            <DatePicker className={inputClass} aria-required value={dates.from_date}
              onChange={(from_date) => setDates({ ...dates, from_date })} />
          </label>
          <label className="text-sm font-medium">
            Hasta
            <DatePicker className={inputClass} aria-required value={dates.through_date}
              onChange={(through_date) => setDates({ ...dates, through_date })} />
          </label>
        </div>
        <p className="text-sm text-slate-600">Las fechas en UTC se aplican a la actividad y a los vencimientos de tareas.</p>
        {validation && <p role="alert" className="text-sm text-red-800">{validation}</p>}
        <button type="submit" className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
          Consultar reporte
        </button>
      </form>
      <p className="text-sm text-slate-600">
        Mostrando del {formatDateOnly(filters.from_date)} al {formatDateOnly(filters.through_date)}
      </p>
      {activity.isLoading && <LoadingState label="Cargando actividad…" />}
      {activity.isError && <ErrorState error={activity.error} />}
      {activity.data && <ActivityReport activity={activity.data} />}
      {academic.isLoading && <LoadingState label="Cargando notas y entregas…" />}
      {academic.isError && <ErrorState error={academic.error} />}
      {academic.data && (
        <>
          <GradesReport grades={academic.data.grades} />
          <DeliveriesReport deliveries={academic.data.deliveries} />
        </>
      )}
      {attendance.isLoading && <LoadingState label="Cargando asistencia…" />}
      {attendance.isError && <ErrorState error={attendance.error} />}
      {attendance.data && (
        <AttendanceReport
          history={attendance.data}
          fromDate={filters.from_date}
          throughDate={filters.through_date}
        />
      )}
    </section>
  );
}

function Panel({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-brand-100 bg-white p-4">
      <h3 className="font-display text-lg font-semibold text-brand-900">{title}</h3>
      {hint && <p className="text-sm text-slate-600">{hint}</p>}
      {children}
    </section>
  );
}

function ActivityReport({ activity }: { activity: Activity }) {
  return (
    <Panel title="Actividad y lectura" hint="El tiempo de lectura está incluido en el tiempo activo del aula.">
      <dl className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-brand-50 p-3">
          <dt className="text-sm text-brand-900">Tiempo activo</dt>
          <dd className="text-xl font-semibold text-brand-900">{duration(activity.active_seconds)}</dd>
        </div>
        <div className="rounded-lg bg-brand-50 p-3">
          <dt className="text-sm text-brand-900">Tiempo de lectura</dt>
          <dd className="text-xl font-semibold text-brand-900">{duration(activity.reading_seconds)}</dd>
        </div>
      </dl>
      {activity.active_seconds === 0 && <p className="text-sm text-slate-600">Sin actividad registrada en este rango.</p>}
      {activity.books.length > 0 && (
        <ul className="space-y-3">
          {activity.books.map((book) => (
            <li key={book.book_id} className="text-sm">
              <div className="flex justify-between gap-3">
                <span className="break-words font-medium">{book.title}</span>
                <span className="shrink-0 tabular-nums text-slate-700">{duration(book.reading_seconds)}</span>
              </div>
              <div aria-hidden="true" className="mt-1 h-2 overflow-hidden rounded-full bg-brand-50">
                <div className="h-full rounded-full bg-brand-500"
                  style={{ width: `${100 * book.reading_seconds / activity.reading_seconds}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function GradesReport({ grades }: { grades: AcademicReport["grades"] }) {
  return (
    <Panel title="Notas publicadas" hint="Historial de notas por criterio y por evaluación.">
      {grades.length === 0 ? <EmptyState title="No hay notas publicadas" /> : (
        <div className="overflow-x-auto">
          <table aria-label="Notas publicadas" className="w-full text-sm">
            <thead className="bg-brand-50 text-brand-900">
              <tr>{["Curso", "Período", "Criterio o evaluación", "Nota"].map((label) =>
                <th key={label} scope="col" className={cellClass}>{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {grades.map((grade) => (
                <tr key={grade.kind + grade.id}>
                  <td className={cellClass}>
                    <Link className="focus-ring text-brand-700 underline" to={`/courses/${grade.course_id}?tab=notas`}>
                      {grade.course_name}
                    </Link>
                  </td>
                  <td className={cellClass}>{grade.period ?? "Sin período"}</td>
                  <td className={cellClass}>
                    {grade.item}
                    <span className="block text-xs text-slate-600">{grade.kind === "criterion" ? "Criterio" : "Evaluación"}</span>
                  </td>
                  <td className={`${cellClass} whitespace-nowrap tabular-nums`}>
                    {scoreFormat.format(Number(grade.score))} / {scoreFormat.format(Number(grade.max_score))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function AttendanceReport({
  history,
  fromDate,
  throughDate,
}: {
  history: StudentAttendanceHistoryItem[];
  fromDate: string;
  throughDate: string;
}) {
  const rows = history.filter(
    (item) => item.session_date >= fromDate && item.session_date <= throughDate,
  );
  const counts = { present: 0, absent: 0, late: 0, justified: 0 } as Record<
    StudentAttendanceHistoryItem["status"],
    number
  >;
  for (const row of rows) counts[row.status]++;

  return (
    <Panel title="Asistencia" hint="Estado por clase en el rango seleccionado.">
      {rows.length === 0 ? (
        <EmptyState title="No hay asistencia registrada en este rango" />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(Object.keys(counts) as (keyof typeof counts)[]).map((status) => (
              <div className={`rounded-md p-2 ${ATTENDANCE_STATUS_CLASSES[status]}`} key={status}>
                <dt className="text-xs font-medium">{ATTENDANCE_STATUS_LABELS[status]}</dt>
                <dd className="text-xl font-semibold">{counts[status]}</dd>
              </div>
            ))}
          </dl>
          <div className="overflow-x-auto">
            <table aria-label="Historial de asistencia" className="w-full text-sm">
              <thead className="bg-brand-50 text-brand-900">
                <tr>
                  {["Fecha", "Estado", "Justificación"].map((label) => (
                    <th key={label} scope="col" className={cellClass}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr key={row.session_id}>
                    <td className={cellClass}>
                      <Link
                        className="focus-ring text-brand-700 underline"
                        to={`/courses/${row.course_id}?tab=asistencia`}
                      >
                        {formatDateOnly(row.session_date)}
                      </Link>
                    </td>
                    <td className={cellClass}>
                      <span
                        className={`whitespace-nowrap rounded px-2 py-1 text-xs font-medium ${ATTENDANCE_STATUS_CLASSES[row.status]}`}
                      >
                        {ATTENDANCE_STATUS_LABELS[row.status]}
                      </span>
                    </td>
                    <td className={cellClass}>{row.justification ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Panel>
  );
}

function DeliveriesReport({ deliveries }: { deliveries: AcademicReport["deliveries"] }) {
  const counts = { on_time: 0, late: 0, overdue: 0, pending: 0 };
  for (const delivery of deliveries) counts[delivery.status]++;

  return (
    <Panel title="Seguimiento de entregas" hint="Tareas publicadas de las matrículas activas que vencen en el rango seleccionado.">
      {deliveries.length === 0 ? <EmptyState title="No hay tareas con vencimiento en este rango" /> : (
        <>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(Object.keys(deliveryStatus) as DeliveryStatus[]).map((status) => (
              <div className={`rounded-md p-2 ${deliveryStatus[status].color}`} key={status}>
                <dt className="text-xs font-medium">{deliveryStatus[status].label}</dt>
                <dd className="text-xl font-semibold">{counts[status]}</dd>
              </div>
            ))}
          </dl>
          <div className="overflow-x-auto">
            <table aria-label="Seguimiento de entregas" className="w-full text-sm">
              <thead className="bg-brand-50 text-brand-900">
                <tr>{["Tarea", "Vence (UTC)", "Entregada (UTC)", "Estado"].map((label) =>
                  <th key={label} scope="col" className={cellClass}>{label}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deliveries.map((delivery) => (
                  <tr key={delivery.id}>
                    <td className={cellClass}>
                      <Link className="focus-ring text-brand-700 underline" to={`/assignments/${delivery.id}`}>{delivery.title}</Link>
                      <span className="block text-xs text-slate-600">{delivery.course_name}</span>
                    </td>
                    <td className={`${cellClass} whitespace-nowrap`}>{timestamp.format(new Date(delivery.due_at))}</td>
                    <td className={`${cellClass} whitespace-nowrap`}>
                      {delivery.submitted_at ? timestamp.format(new Date(delivery.submitted_at)) : "—"}
                    </td>
                    <td className={cellClass}>
                      <span className={`whitespace-nowrap rounded px-2 py-1 text-xs font-medium ${deliveryStatus[delivery.status].color}`}>
                        {deliveryStatus[delivery.status].label}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Panel>
  );
}
