import { ReportNavigation } from "../components/ReportNavigation";
import { DatePicker } from "../components/DatePicker";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EmptyState, ErrorState, LoadingState } from "../components/States";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import { formatDateOnly } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { defaultReportDates, useReportOptions, type ReportOption } from "../lib/reportFilters";

type GroupBy = "year" | "grade" | "course";

interface Filters {
  group_by: GroupBy;
  year_id: string;
  grade_id: string;
  course_id: string;
  from_date: string;
  through_date: string;
}

interface Totals {
  key: string;
  label: string;
  students: number;
  active_seconds: number;
  reading_seconds: number;
  books: { id: string; title: string; seconds: number }[];
  criterion_count: number;
  criterion_percent: string | null;
  evaluation_count: number;
  evaluation_percent: string | null;
  on_time: number;
  late: number;
  overdue: number;
  pending: number;
  outstanding_amount: string;
  overdue_amount: string;
  overdue_student_months: number;
  attendance_present: number;
  attendance_absent: number;
  attendance_late: number;
  attendance_justified: number;
}

const inputClass = "focus-ring mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";
const number = new Intl.NumberFormat("es-SV", { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("es-SV", { style: "percent", maximumFractionDigits: 1 });

function defaultFilters(): Filters {
  return { group_by: "grade", year_id: "", grade_id: "", course_id: "", ...defaultReportDates() };
}

function duration(seconds: number) {
  if (seconds < 60) return `${number.format(seconds)} s`;
  if (seconds < 3600) return `${number.format(seconds / 60)} min`;
  return `${number.format(seconds / 3600)} h`;
}

function grade(score: string | null, count: number) {
  return score === null ? "Sin notas" : `${percent.format(Number(score) / 100)} · ${number.format(count)} notas`;
}

export function ConsolidatedReportsPage() {
  const { activeSchoolId, me } = useAuth();
  if (!activeSchoolId || !me) return null;
  return <ConsolidatedReport key={activeSchoolId + me.id} schoolId={activeSchoolId} userId={me.id} />;
}

function ConsolidatedReport({ schoolId, userId }: { schoolId: string; userId: string }) {
  const [draft, setDraft] = useState(defaultFilters);
  const [applied, setApplied] = useState(draft);
  const [validation, setValidation] = useState("");
  const scope = ["reports", "consolidated", schoolId, userId];
  const options = useReportOptions(schoolId, userId);
  const report = useQuery({
    queryKey: [...scope, applied],
    queryFn: async ({ signal }) => {
      const params = Object.fromEntries(Object.entries(applied).filter(([, value]) => value !== ""));
      return (await apiClient.get<{ total: Totals; groups: Totals[] }>("/reports/consolidated", {
        signal, params: { ...params, school_id: schoolId },
      })).data;
    },
    enabled: options.isSuccess,
  });

  return (
    <div className="space-y-5">
      <h1 className="font-display text-2xl font-semibold text-brand-900">Reportería</h1>
      <ReportNavigation />
      {options.isLoading && <LoadingState label="Cargando filtros…" />}
      {options.isError && <ErrorState error={options.error} />}
      {options.data && (
        <form
          className="space-y-3 rounded-xl border border-brand-100 bg-white p-4"
          onSubmit={(event) => {
            event.preventDefault();
            const days = (Date.parse(draft.through_date) - Date.parse(draft.from_date)) / 86400000;
            if (!Number.isFinite(days) || days < 0 || days >= 366) {
              setValidation("Selecciona un rango de entre 1 y 366 días.");
              return;
            }
            setValidation("");
            if (draft === applied) void report.refetch();
            else setApplied(draft);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-sm font-medium">
              Agrupar por
              <select className={inputClass} value={draft.group_by}
                onChange={(event) => setDraft({ ...draft, group_by: event.target.value as GroupBy })}>
                <option value="grade">Grado</option>
                <option value="course">Curso</option>
                <option value="year">Año académico</option>
              </select>
            </label>
            <FilterSelect label="Año académico" value={draft.year_id} options={options.data.years}
              onChange={(year_id) => setDraft({ ...draft, year_id })} />
            <FilterSelect label="Grado" value={draft.grade_id} options={options.data.grades}
              onChange={(grade_id) => setDraft({ ...draft, grade_id })} />
            <FilterSelect label="Curso" value={draft.course_id} options={options.data.courses}
              onChange={(course_id) => setDraft({ ...draft, course_id })} />
            <label className="text-sm font-medium">
              Desde
              <DatePicker className={inputClass} aria-required value={draft.from_date}
                onChange={(from_date) => setDraft({ ...draft, from_date })} />
            </label>
            <label className="text-sm font-medium">
              Hasta
              <DatePicker className={inputClass} aria-required value={draft.through_date}
                onChange={(through_date) => setDraft({ ...draft, through_date })} />
            </label>
          </div>
          <p className="text-sm text-slate-600">
            Las fechas en UTC se aplican a la actividad y al vencimiento de tareas. Los saldos son actuales.
          </p>
          {validation && <p role="alert" className="text-sm text-red-800">{validation}</p>}
          <button type="submit" className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
            Aplicar filtros
          </button>
        </form>
      )}
      {report.isLoading && <LoadingState label="Calculando el reporte…" />}
      {report.isError && <ErrorState error={report.error} />}
      {report.data && (
        <>
          <p className="text-sm text-slate-600">
            Del {formatDateOnly(applied.from_date)} al {formatDateOnly(applied.through_date)}
          </p>
          {report.data.total.students === 0 ? <EmptyState title="No hay alumnos con estos filtros" /> : (
            <>
              <section className="space-y-3 rounded-xl border border-brand-100 bg-white p-4">
                <h2 className="font-display text-lg font-semibold text-brand-900">Total consolidado</h2>
                <ReportMetrics totals={report.data.total} />
              </section>
              <section className="space-y-3">
                <h2 className="font-display text-lg font-semibold text-brand-900">Comparación por grupo</h2>
                <p className="text-sm text-slate-600">
                  La actividad, la lectura y los pagos corresponden a los alumnos del grupo.
                  Un alumno puede aparecer en varios grupos y se cuenta una sola vez en el total general.
                </p>
                {report.data.groups.length === 0 && <EmptyState title="No hay grupos para mostrar" />}
                {report.data.groups.map((group) => (
                  <details key={group.key} className="rounded-xl border border-brand-100 bg-white p-4">
                    <summary className="focus-ring cursor-pointer rounded font-medium text-brand-900">
                      {group.label}
                      <span className="ml-2 text-sm font-normal text-slate-600">
                        {number.format(group.students)} alumnos · {duration(group.active_seconds)} de actividad · {number.format(group.overdue)} entregas vencidas
                      </span>
                    </summary>
                    <div className="mt-4"><ReportMetrics totals={group} /></div>
                  </details>
                ))}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}

function FilterSelect({ label, value, options, onChange }: {
  label: string; value: string; options: ReportOption[]; onChange: (value: string) => void;
}) {
  return (
    <label className="text-sm font-medium">
      {label}
      <select className={inputClass} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Todos</option>
        {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </label>
  );
}

function ReportMetrics({ totals }: { totals: Totals }) {
  const metrics = [
    { label: "Alumnos", value: number.format(totals.students) },
    { label: "Tiempo activo", value: duration(totals.active_seconds) },
    { label: "Lectura incluida en tiempo activo", value: duration(totals.reading_seconds) },
    { label: "Promedio por criterio", value: grade(totals.criterion_percent, totals.criterion_count) },
    { label: "Promedio por evaluación", value: grade(totals.evaluation_percent, totals.evaluation_count) },
    { label: "Saldo pendiente", value: formatMoney(totals.outstanding_amount) },
    { label: "Saldo vencido", value: formatMoney(totals.overdue_amount) },
    { label: "Meses de atraso acumulados", value: number.format(totals.overdue_student_months) },
  ];
  return (
    <div className="space-y-4 text-sm">
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {metrics.map(({ label, value }) => (
          <div key={label} className="rounded-lg bg-brand-50 p-3">
            <dt className="text-brand-900">{label}</dt>
            <dd className="mt-1 font-semibold tabular-nums text-brand-900">{value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <p className="mb-1 font-semibold text-brand-900">Seguimiento de entregas</p>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ["A tiempo", totals.on_time], ["Con retraso", totals.late],
            ["Pendientes", totals.pending], ["Vencidas", totals.overdue],
          ].map(([label, value]) => (
            <div key={label} className="rounded-md border border-brand-100 p-2">
              <dt>{label}</dt><dd className="font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div>
        <p className="mb-1 font-semibold text-brand-900">Asistencia</p>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ["Presente", totals.attendance_present], ["Ausente", totals.attendance_absent],
            ["Tardanza", totals.attendance_late], ["Justificada", totals.attendance_justified],
          ].map(([label, value]) => (
            <div key={label} className="rounded-md border border-brand-100 p-2">
              <dt>{label}</dt><dd className="font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {totals.books.length > 0 && (
        <details>
          <summary className="focus-ring cursor-pointer rounded font-semibold text-brand-900">Lectura por libro</summary>
          <ul className="mt-2 space-y-2">
            {totals.books.map((book) => (
              <li key={book.id}>
                <div className="flex justify-between gap-3">
                  <span className="break-words">{book.title}</span>
                  <span className="shrink-0 tabular-nums">{duration(book.seconds)}</span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-brand-50" aria-hidden="true">
                  <div className="h-full rounded-full bg-brand-500"
                    style={{ width: `${100 * book.seconds / totals.reading_seconds}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
