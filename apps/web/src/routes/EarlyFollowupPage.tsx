import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { DatePicker } from "../components/DatePicker";
import { ReportNavigation } from "../components/ReportNavigation";
import {
  FilterPanel, FilterSelect, RefreshingHint, reportInputClass, reportLabelClass,
} from "../components/ReportUi";
import { EmptyState, ErrorState, LoadingState } from "../components/States";
import { CalendarIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from "../components/icons";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import { formatDateOnly } from "../lib/dates";
import { defaultReportDates, useReportOptions } from "../lib/reportFilters";

const labels = {
  overdue: "Tareas vencidas",
  late: "Entregas con retraso",
  low_grade: "Bajo rendimiento",
};
type Signal = keyof typeof labels;

// Severidad visual por señal; el texto de la señal siempre acompaña al color.
const SIGNAL_CLASSES: Record<Signal, string> = {
  overdue: "bg-red-50 text-red-800 ring-red-200",
  low_grade: "bg-orange-50 text-orange-800 ring-orange-200",
  late: "bg-amber-50 text-amber-800 ring-amber-200",
};

interface FollowupCase {
  student_id: string;
  student_number: string;
  student_name: string | null;
  course_id: string;
  course_name: string;
  overdue: number;
  late: number;
  criterion_count: number;
  criterion_percent: string | null;
  evaluation_count: number;
  evaluation_percent: string | null;
  active_seconds: number;
  signals: Signal[];
}

interface FollowupReport {
  cases: FollowupCase[];
  students: number;
  total_cases: number;
  page: number;
  page_size: number;
}

const pageButtonClass =
  "focus-ring inline-flex min-h-10 items-center gap-1 rounded-full border border-brand-200 bg-white px-3 text-sm font-medium text-brand-800 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50";
const number = new Intl.NumberFormat("es-SV", { maximumFractionDigits: 1 });

const THRESHOLDS = [
  ["overdue_min", "Tareas vencidas (mínimo)", 1],
  ["late_min", "Entregas tardías (mínimo)", 1],
  ["grade_below", "Promedio inferior a (%)", 0],
  ["grade_min_count", "Notas publicadas (mínimo)", 1],
] as const;

function defaultFilters() {
  return {
    ...defaultReportDates(),
    year_id: "",
    grade_id: "",
    course_id: "",
    signal: "",
    overdue_min: "2",
    late_min: "2",
    grade_below: "70",
    grade_min_count: "1",
  };
}
type Filters = ReturnType<typeof defaultFilters>;

function sameFilters(a: Filters, b: Filters) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function EarlyFollowupPage() {
  const { activeSchoolId, me } = useAuth();
  if (!activeSchoolId || !me) return null;
  return <SchoolFollowup key={activeSchoolId + me.id} schoolId={activeSchoolId} userId={me.id} />;
}

function SchoolFollowup({ schoolId, userId }: { schoolId: string; userId: string }) {
  const [draft, setDraft] = useState(defaultFilters);
  const [applied, setApplied] = useState(draft);
  const [page, setPage] = useState(1);
  const [validation, setValidation] = useState("");
  const options = useReportOptions(schoolId, userId);
  const report = useQuery({
    queryKey: ["reports", "early-followup", schoolId, userId, applied, page],
    queryFn: async ({ signal }) => {
      const filters = Object.fromEntries(Object.entries(applied).filter(([, value]) => value !== ""));
      return (await apiClient.get<FollowupReport>("/reports/early-followup", {
        signal, params: { ...filters, school_id: schoolId, page },
      })).data;
    },
    enabled: options.isSuccess,
    gcTime: 0,
  });

  function change(name: keyof Filters, value: string) {
    setDraft((previous) => ({ ...previous, [name]: value }));
    setValidation("");
  }

  const data = report.data;
  const totalPages = data ? Math.ceil(data.total_cases / data.page_size) : 0;
  const firstShown = data ? (data.page - 1) * data.page_size + 1 : 0;
  const lastShown = data ? firstShown + data.cases.length - 1 : 0;
  const thresholdSummary = `≥ ${draft.overdue_min} vencidas · ≥ ${draft.late_min} tardías · promedio < ${draft.grade_below} % con ≥ ${draft.grade_min_count} notas`;

  return (
    <div className="space-y-6">
      <ReportNavigation />
      {options.isLoading && <LoadingState label="Cargando filtros…" />}
      {options.isError && <ErrorState error={options.error} />}
      {options.data && (
        <FilterPanel
          title="Filtros de seguimiento"
          footnote="El rango usa fechas UTC. Cuenta tareas que vencen y notas publicadas o actualizadas en ese período."
          validation={validation}
          dirty={!sameFilters(draft, applied)}
          onReset={() => {
            setDraft(defaultFilters());
            setValidation("");
          }}
          onSubmit={() => {
            const days = (Date.parse(draft.through_date) - Date.parse(draft.from_date)) / 86400000;
            if (!Number.isFinite(days) || days < 0 || days >= 366) {
              setValidation("Selecciona un rango de entre 1 y 366 días.");
              return;
            }
            if (sameFilters(draft, applied) && page === 1) void report.refetch();
            else {
              setApplied(draft);
              setPage(1);
            }
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className={reportLabelClass}>
              Desde
              <DatePicker className={reportInputClass} value={draft.from_date} aria-required
                onChange={(value) => change("from_date", value)} />
            </label>
            <label className={reportLabelClass}>
              Hasta
              <DatePicker className={reportInputClass} value={draft.through_date} aria-required
                onChange={(value) => change("through_date", value)} />
            </label>
            <FilterSelect label="Señal" value={draft.signal} allLabel="Todas las señales"
              options={Object.entries(labels).map(([id, label]) => ({ id, label }))}
              onChange={(value) => change("signal", value)} />
            <FilterSelect label="Año académico" options={options.data.years} value={draft.year_id}
              onChange={(value) => change("year_id", value)} />
            <FilterSelect label="Grado" options={options.data.grades} value={draft.grade_id}
              allLabel="Todos los grados" onChange={(value) => change("grade_id", value)} />
            <FilterSelect label="Curso" options={options.data.courses} value={draft.course_id}
              allLabel="Todos los cursos" onChange={(value) => change("course_id", value)} />
          </div>
          <details className="group rounded-xl border border-brand-100 bg-brand-50/50">
            <summary className="focus-ring flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl px-4 py-3 [&::-webkit-details-marker]:hidden">
              <span className="text-sm font-semibold text-brand-900">Umbrales de alerta</span>
              <span className="flex items-center gap-2 text-xs text-brand-700">
                {thresholdSummary}
                <ChevronDownIcon className="size-4 shrink-0 text-brand-600 motion-safe:transition-transform group-open:rotate-180" />
              </span>
            </summary>
            <fieldset className="grid gap-4 border-t border-brand-100 px-4 py-4 sm:grid-cols-2 lg:grid-cols-4">
              <legend className="sr-only">Umbrales de alerta</legend>
              {THRESHOLDS.map(([key, label, min]) => (
                <label key={key} className={reportLabelClass}>
                  {label}
                  <input type="number" min={min} max={100} step={key === "grade_below" ? "0.1" : "1"}
                    required className={reportInputClass} value={draft[key]}
                    onChange={(event) => change(key, event.target.value)}
                    onInvalid={(event) => event.currentTarget.closest("details")?.setAttribute("open", "")} />
                </label>
              ))}
            </fieldset>
          </details>
        </FilterPanel>
      )}
      {report.isLoading && <LoadingState label="Revisando los cursos…" />}
      {report.isError && <ErrorState error={report.error} />}
      {data && (
        <section aria-labelledby="followup-results" className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="followup-results" className="font-display text-lg font-semibold text-brand-900">Alumnos para revisar</h2>
              <p className="mt-1 text-sm text-brand-700">
                Cada caso es un alumno en un curso. El tiempo activo es de toda el aula y se muestra como contexto.
              </p>
            </div>
            <RefreshingHint active={report.isFetching} />
          </div>
          <dl className="grid gap-3 sm:grid-cols-3" role="status">
            <SummaryTile label="Período">
              <span className="inline-flex items-center gap-1.5">
                <CalendarIcon className="size-4 text-brand-600" />
                {formatDateOnly(applied.from_date)} – {formatDateOnly(applied.through_date)}
              </span>
            </SummaryTile>
            <SummaryTile label="Alumnos revisados">{number.format(data.students)}</SummaryTile>
            <SummaryTile label="Casos con alerta" emphasis={data.total_cases > 0}>{number.format(data.total_cases)}</SummaryTile>
          </dl>
          {data.total_cases === 0 ? (
            <EmptyState title="Sin alertas para estos filtros" description="Puedes ampliar el rango o ajustar los umbrales." />
          ) : (
            <div className="overflow-hidden rounded-2xl border border-brand-100 bg-white shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Alumnos para revisar</caption>
                  <thead className="bg-brand-50 text-xs font-semibold text-brand-900">
                    <tr>{["Alumno y curso", "Señales", "Entregas", "Promedios", "Tiempo activo"].map((label) => (
                      <th key={label} scope="col" className="px-4 py-3">{label}</th>
                    ))}</tr>
                  </thead>
                  <tbody className="divide-y divide-brand-100">
                    {data.cases.map((item) => (
                      <CaseRow key={item.student_id + item.course_id} item={item} thresholds={applied} />
                    ))}
                  </tbody>
                </table>
              </div>
              {totalPages > 1 && (
                <nav aria-label="Páginas de seguimiento"
                  className="flex flex-wrap items-center justify-between gap-3 border-t border-brand-100 px-4 py-3">
                  <span className="text-sm text-brand-700 tabular-nums">
                    {firstShown}–{lastShown} de {data.total_cases} casos
                  </span>
                  <div className="flex items-center gap-2">
                    <button type="button" className={pageButtonClass} disabled={page <= 1}
                      onClick={() => setPage(page - 1)}>
                      <ChevronLeftIcon className="size-4" />Anterior
                    </button>
                    <span className="px-1 text-sm text-brand-800 tabular-nums">Página {page} de {totalPages}</span>
                    <button type="button" className={pageButtonClass} disabled={page >= totalPages}
                      onClick={() => setPage(page + 1)}>
                      Siguiente<ChevronRightIcon className="size-4" />
                    </button>
                  </div>
                </nav>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function SummaryTile({ label, children, emphasis }: { label: string; children: ReactNode; emphasis?: boolean }) {
  return (
    <div className="rounded-xl border border-brand-100 bg-white p-4">
      <dt className="text-xs font-medium text-brand-700">{label}</dt>
      <dd className={`mt-1 font-display text-lg font-semibold tabular-nums ${emphasis ? "text-red-700" : "text-brand-900"}`}>
        {children}
      </dd>
    </div>
  );
}

function CaseRow({ item, thresholds }: { item: FollowupCase; thresholds: Filters }) {
  const overdueHit = item.overdue >= Number(thresholds.overdue_min);
  const lateHit = item.late >= Number(thresholds.late_min);
  const lowScore = (value: string | null) => value !== null && Number(value) < Number(thresholds.grade_below);
  return (
    <tr className="align-top hover:bg-brand-50/40">
      <td className="min-w-56 px-4 py-3">
        <Link to={`/students/${item.student_id}`}
          className="focus-ring rounded font-semibold text-brand-800 underline-offset-2 hover:text-brand-900 hover:underline">
          {item.student_name ?? "Sin nombre"}
        </Link>
        <p className="text-xs text-brand-600 tabular-nums">N.º {item.student_number}</p>
        <p className="mt-1 text-brand-800">{item.course_name}</p>
      </td>
      <td className="min-w-40 px-4 py-3">
        <ul className="flex flex-wrap gap-1.5">
          {item.signals.map((signal) => (
            <li key={signal}
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${SIGNAL_CLASSES[signal]}`}>
              {labels[signal]}
            </li>
          ))}
        </ul>
      </td>
      <td className="whitespace-nowrap px-4 py-3 tabular-nums">
        <p className={overdueHit ? "font-semibold text-red-700" : "text-brand-900"}>{item.overdue} vencidas</p>
        <p className={lateHit ? "font-semibold text-amber-800" : "text-brand-700"}>{item.late} con retraso</p>
      </td>
      <td className="min-w-44 px-4 py-3 tabular-nums">
        {item.criterion_percent === null && item.evaluation_percent === null && (
          <span className="text-brand-600">Sin notas en el rango</span>
        )}
        {item.criterion_percent !== null && (
          <p className={lowScore(item.criterion_percent) ? "font-semibold text-orange-800" : "text-brand-900"}>
            Criterios: {number.format(Number(item.criterion_percent))} %
            <span className="ml-1 text-xs font-normal text-brand-600">({item.criterion_count})</span>
          </p>
        )}
        {item.evaluation_percent !== null && (
          <p className={lowScore(item.evaluation_percent) ? "font-semibold text-orange-800" : "text-brand-900"}>
            Evaluaciones: {number.format(Number(item.evaluation_percent))} %
            <span className="ml-1 text-xs font-normal text-brand-600">({item.evaluation_count})</span>
          </p>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3 tabular-nums text-brand-800">
        {item.active_seconds > 0
          ? `${number.format(item.active_seconds / 60)} min`
          : <span className="text-brand-600">Sin registro</span>}
      </td>
    </tr>
  );
}
