import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { DatePicker } from "../components/DatePicker";
import { ReportNavigation } from "../components/ReportNavigation";
import { EmptyState, ErrorState, LoadingState } from "../components/States";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import { formatDateOnly } from "../lib/dates";
import { defaultReportDates, useReportOptions, type ReportOption } from "../lib/reportFilters";

const labels = {
  overdue: "Tareas vencidas",
  late: "Entregas con retraso",
  low_grade: "Bajo rendimiento",
};
type Signal = keyof typeof labels;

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

const inputClass = "focus-ring mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm";
const buttonClass = "focus-ring rounded-md border border-brand-200 px-3 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50";
const linkClass = "focus-ring rounded font-medium text-brand-700 underline hover:text-brand-900";
const number = new Intl.NumberFormat("es-SV", { maximumFractionDigits: 1 });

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

  function change(name: keyof typeof draft, value: string) {
    setDraft((previous) => ({ ...previous, [name]: value }));
    setValidation("");
  }

  const totalPages = report.data ? Math.ceil(report.data.total_cases / report.data.page_size) : 0;

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold text-brand-900">Reportería</h1>
      <ReportNavigation />
      <h2 className="font-display text-xl font-semibold text-brand-900">Seguimiento temprano</h2>
      {options.isLoading && <LoadingState label="Cargando filtros…" />}
      {options.isError && <ErrorState error={options.error} />}
      {options.data && (
        <form className="space-y-4 rounded-xl border border-brand-100 bg-white p-4"
          onSubmit={(event) => {
            event.preventDefault();
            const days = (Date.parse(draft.through_date) - Date.parse(draft.from_date)) / 86400000;
            if (!Number.isFinite(days) || days < 0 || days >= 366) {
              setValidation("Selecciona un rango de entre 1 y 366 días.");
              return;
            }
            if (draft === applied && page === 1) void report.refetch();
            else {
              setApplied(draft);
              setPage(1);
            }
          }}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <FilterSelect label="Año académico" options={options.data.years} value={draft.year_id}
              onChange={(value) => change("year_id", value)} />
            <FilterSelect label="Grado" options={options.data.grades} value={draft.grade_id}
              onChange={(value) => change("grade_id", value)} />
            <FilterSelect label="Curso" options={options.data.courses} value={draft.course_id}
              onChange={(value) => change("course_id", value)} />
            <label className="text-sm font-medium">
              Desde
              <DatePicker className={inputClass} value={draft.from_date} aria-required
                onChange={(value) => change("from_date", value)} />
            </label>
            <label className="text-sm font-medium">
              Hasta
              <DatePicker className={inputClass} value={draft.through_date} aria-required
                onChange={(value) => change("through_date", value)} />
            </label>
            <FilterSelect label="Señal" value={draft.signal}
              options={Object.entries(labels).map(([id, label]) => ({ id, label }))}
              onChange={(value) => change("signal", value)} />
          </div>
          <fieldset className="grid gap-3 border-t border-brand-100 pt-2 sm:grid-cols-2 lg:grid-cols-4">
            <legend className="pr-2 text-sm font-semibold text-brand-900">Umbrales de alerta</legend>
            {([
              ["overdue_min", "Mínimo de tareas vencidas", 1],
              ["late_min", "Mínimo de entregas tardías", 1],
              ["grade_below", "Promedio inferior a (%)", 0],
              ["grade_min_count", "Mínimo de notas publicadas", 1],
            ] as const).map(([key, label, min]) => (
              <label key={key} className="text-sm font-medium">
                {label}
                <input type="number" min={min} max={100} step={key === "grade_below" ? "0.1" : "1"}
                  required className={inputClass} value={draft[key]}
                  onChange={(event) => change(key, event.target.value)} />
              </label>
            ))}
          </fieldset>
          <p className="text-sm text-slate-600">
            El rango usa fechas UTC. Cuenta las tareas que vencen y las notas publicadas o actualizadas en ese período.
          </p>
          {validation && <p role="alert" className="text-sm text-red-700">{validation}</p>}
          <button type="submit" className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">
            Aplicar filtros
          </button>
        </form>
      )}
      {report.isLoading && <LoadingState label="Revisando los cursos…" />}
      {report.isError && <ErrorState error={report.error} />}
      {report.data && (
        <>
          <p className="text-sm text-slate-600" role="status">
            {formatDateOnly(applied.from_date)} al {formatDateOnly(applied.through_date)} · {report.data.students} alumnos · {report.data.total_cases} casos
          </p>
          {report.data.total_cases === 0 ? (
            <EmptyState title="Sin alertas para estos filtros" description="Puedes ampliar el rango o ajustar los umbrales." />
          ) : (
            <section className="space-y-3 rounded-xl border border-brand-100 bg-white p-4">
              <h3 className="font-semibold text-brand-900">Alumnos para revisar</h3>
              <p className="text-sm text-slate-600">
                Cada caso corresponde a un alumno en un curso. El tiempo activo corresponde a toda el aula y se muestra como contexto.
              </p>
              <div className="overflow-x-auto">
                <table aria-label="Alumnos para revisar" className="w-full text-left text-sm">
                  <thead className="bg-brand-50 text-brand-900">
                    <tr>{["Alumno y curso", "Señales", "Entregas", "Notas publicadas", "Tiempo activo"].map((label) => (
                      <th key={label} scope="col" className="px-3 py-2">{label}</th>
                    ))}</tr>
                  </thead>
                  <tbody className="divide-y divide-brand-100">
                    {report.data.cases.map((item) => <CaseRow key={item.student_id + item.course_id} item={item} />)}
                  </tbody>
                </table>
              </div>
              {totalPages > 1 && (
                <nav aria-label="Páginas de seguimiento" className="flex flex-wrap items-center justify-end gap-2">
                  <button type="button" className={buttonClass} disabled={page <= 1}
                    onClick={() => setPage(page - 1)}>Anterior</button>
                  <span className="text-sm text-slate-600">Página {page} de {totalPages}</span>
                  <button type="button" className={buttonClass} disabled={page >= totalPages}
                    onClick={() => setPage(page + 1)}>Siguiente</button>
                </nav>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function FilterSelect({ label, options, value, onChange }: {
  label: string; options: ReportOption[]; value: string; onChange: (value: string) => void;
}) {
  return (
    <label className="text-sm font-medium">
      {label}
      <select className={inputClass} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Todos</option>
        {options.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
    </label>
  );
}

function CaseRow({ item }: { item: FollowupCase }) {
  return (
    <tr className="align-top">
      <td className="min-w-48 px-3 py-2">
        <Link to={`/students/${item.student_id}`} className={linkClass}>
          {item.student_name ?? "Sin nombre"} · {item.student_number}
        </Link>
        <p className="mt-1 text-slate-600">{item.course_name}</p>
      </td>
      <td className="min-w-36 px-3 py-2">
        <ul className="flex flex-wrap gap-1">
          {item.signals.map((signal) => (
            <li key={signal} className="rounded-full bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900">
              {labels[signal]}
            </li>
          ))}
        </ul>
      </td>
      <td className="whitespace-nowrap px-3 py-2 tabular-nums">
        <p>{item.overdue} vencidas</p><p>{item.late} con retraso</p>
      </td>
      <td className="min-w-36 px-3 py-2 tabular-nums">
        {item.criterion_percent === null && item.evaluation_percent === null && "Sin notas en el rango"}
        {item.criterion_percent !== null && <p>Criterios: {number.format(Number(item.criterion_percent))}% ({item.criterion_count})</p>}
        {item.evaluation_percent !== null && <p>Evaluaciones: {number.format(Number(item.evaluation_percent))}% ({item.evaluation_count})</p>}
      </td>
      <td className="whitespace-nowrap px-3 py-2 tabular-nums">
        {item.active_seconds > 0
          ? `${number.format(item.active_seconds / 60)} min`
          : "Sin registro"}
      </td>
    </tr>
  );
}
