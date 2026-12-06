import { ReportNavigation } from "../components/ReportNavigation";
import { ReportAssistant } from "../components/ReportAssistant";
import { DatePicker } from "../components/DatePicker";
import { Fragment, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { EmptyState, ErrorState, LoadingState } from "../components/States";
import { ChevronDownIcon, CalendarIcon } from "../components/icons";
import {
  FilterPanel, FilterSelect, ProportionBar, RefreshingHint, reportInputClass, reportLabelClass,
} from "../components/ReportUi";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import { formatDateOnly } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { defaultReportDates, useReportOptions } from "../lib/reportFilters";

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

const GROUP_LABELS: Record<GroupBy, string> = { grade: "Grado", course: "Curso", year: "Año académico" };

const number = new Intl.NumberFormat("es-SV", { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("es-SV", { style: "percent", maximumFractionDigits: 1 });

function defaultFilters(): Filters {
  return { group_by: "grade", year_id: "", grade_id: "", course_id: "", ...defaultReportDates() };
}

function sameFilters(a: Filters, b: Filters) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function duration(seconds: number) {
  if (seconds < 60) return `${number.format(seconds)} s`;
  if (seconds < 3600) return `${number.format(seconds / 60)} min`;
  return `${number.format(seconds / 3600)} h`;
}

function score(value: string | null) {
  return value === null ? "—" : percent.format(Number(value) / 100);
}

function attendanceRate(totals: Totals) {
  const total = totals.attendance_present + totals.attendance_absent + totals.attendance_late + totals.attendance_justified;
  return total === 0 ? "—" : percent.format(totals.attendance_present / total);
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

  function update(patch: Partial<Filters>) {
    setDraft((previous) => ({ ...previous, ...patch }));
    setValidation("");
  }

  return (
    <div className="space-y-6">
      <ReportNavigation />
      {options.isLoading && <LoadingState label="Cargando filtros…" />}
      {options.isError && <ErrorState error={options.error} />}
      {options.data && (
        <FilterPanel
          title="Filtros del reporte"
          footnote="Las fechas (UTC) aplican a la actividad y al vencimiento de tareas. Los saldos son actuales."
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
            setValidation("");
            if (sameFilters(draft, applied)) void report.refetch();
            else setApplied(draft);
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className={reportLabelClass}>
              Desde
              <DatePicker className={reportInputClass} aria-required value={draft.from_date}
                onChange={(from_date) => update({ from_date })} />
            </label>
            <label className={reportLabelClass}>
              Hasta
              <DatePicker className={reportInputClass} aria-required value={draft.through_date}
                onChange={(through_date) => update({ through_date })} />
            </label>
            <label className={`${reportLabelClass} lg:col-span-2`}>
              Agrupar resultados por
              <select className={reportInputClass} value={draft.group_by}
                onChange={(event) => update({ group_by: event.target.value as GroupBy })}>
                <option value="grade">Grado</option>
                <option value="course">Curso</option>
                <option value="year">Año académico</option>
              </select>
            </label>
            <FilterSelect label="Año académico" value={draft.year_id} options={options.data.years}
              onChange={(year_id) => update({ year_id })} />
            <FilterSelect label="Grado" value={draft.grade_id} options={options.data.grades}
              allLabel="Todos los grados" onChange={(grade_id) => update({ grade_id })} />
            <div className="sm:col-span-2">
              <FilterSelect label="Curso" value={draft.course_id} options={options.data.courses}
                allLabel="Todos los cursos" onChange={(course_id) => update({ course_id })} />
            </div>
          </div>
        </FilterPanel>
      )}
      {report.isLoading && <LoadingState label="Calculando el reporte…" />}
      {report.isError && <ErrorState error={report.error} />}
      {report.data && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-sm font-medium text-brand-800 ring-1 ring-brand-100">
              <CalendarIcon className="size-4 text-brand-600" />
              {formatDateOnly(applied.from_date)} – {formatDateOnly(applied.through_date)}
            </span>
            <span className="text-sm text-brand-700">Agrupado por {GROUP_LABELS[applied.group_by].toLowerCase()}</span>
            <RefreshingHint active={report.isFetching} />
          </div>
          {report.data.total.students === 0 ? (
            <EmptyState title="No hay alumnos con estos filtros" description="Amplía el rango de fechas o quita algún filtro." />
          ) : (
            <>
              <section aria-labelledby="report-total" className="space-y-3">
                <h2 id="report-total" className="font-display text-lg font-semibold text-brand-900">Total consolidado</h2>
                <ReportMetrics totals={report.data.total} />
              </section>
              <GroupComparison groups={report.data.groups} groupBy={applied.group_by} />
              {/* key: al aplicar otros filtros la conversación empieza de cero,
                  porque las respuestas anteriores hablaban de otro reporte. */}
              <ReportAssistant key={JSON.stringify(applied)} schoolId={schoolId} filters={applied} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function GroupComparison({ groups, groupBy }: { groups: Totals[]; groupBy: GroupBy }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section aria-labelledby="report-groups" className="space-y-3">
      <div>
        <h2 id="report-groups" className="font-display text-lg font-semibold text-brand-900">
          Comparación por {GROUP_LABELS[groupBy].toLowerCase()}
        </h2>
        <p className="mt-1 text-sm text-brand-700">
          Un alumno puede aparecer en varios grupos; en el total consolidado se cuenta una sola vez.
          Abre una fila para ver el detalle completo.
        </p>
      </div>
      {groups.length === 0 ? <EmptyState title="No hay grupos para mostrar" /> : (
        <div className="overflow-hidden rounded-2xl border border-brand-100 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Comparación por {GROUP_LABELS[groupBy].toLowerCase()}</caption>
              <thead className="bg-brand-50 text-xs font-semibold text-brand-900">
                <tr>
                  <th scope="col" className="px-4 py-3">{GROUP_LABELS[groupBy]}</th>
                  <th scope="col" className="px-4 py-3 text-right">Alumnos</th>
                  <th scope="col" className="px-4 py-3 text-right">Tiempo activo</th>
                  <th scope="col" className="px-4 py-3 text-right">Prom. evaluaciones</th>
                  <th scope="col" className="px-4 py-3 text-right">Asistencia</th>
                  <th scope="col" className="px-4 py-3 text-right">Entregas vencidas</th>
                  <th scope="col" className="px-4 py-3 text-right">Saldo vencido</th>
                  <th scope="col" className="px-4 py-3"><span className="sr-only">Detalle</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {groups.map((group) => {
                  const expanded = open === group.key;
                  const detailId = `group-detail-${group.key}`;
                  return (
                    <Fragment key={group.key}>
                      <tr className={expanded ? "bg-brand-50/60" : "hover:bg-brand-50/40"}>
                        <th scope="row" className="px-4 py-3 font-medium text-brand-900">{group.label}</th>
                        <td className="px-4 py-3 text-right tabular-nums">{number.format(group.students)}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{duration(group.active_seconds)}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{score(group.evaluation_percent)}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{attendanceRate(group)}</td>
                        <td className={`px-4 py-3 text-right tabular-nums ${group.overdue > 0 ? "font-semibold text-red-700" : ""}`}>
                          {number.format(group.overdue)}
                        </td>
                        <td className={`px-4 py-3 text-right tabular-nums ${Number(group.overdue_amount) > 0 ? "font-semibold text-red-700" : ""}`}>
                          {formatMoney(group.overdue_amount)}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <button type="button" aria-expanded={expanded} aria-controls={detailId}
                            onClick={() => setOpen(expanded ? null : group.key)}
                            className="focus-ring inline-flex min-h-10 items-center gap-1 rounded-full px-3 text-sm font-medium text-brand-700 hover:bg-brand-100">
                            {expanded ? "Ocultar" : "Detalle"}
                            <span className="sr-only"> de {group.label}</span>
                            <ChevronDownIcon className={`size-4 motion-safe:transition-transform ${expanded ? "rotate-180" : ""}`} />
                          </button>
                        </td>
                      </tr>
                      {expanded && (
                        <tr id={detailId} className="bg-brand-50/60">
                          <td colSpan={8} className="px-4 pb-5 pt-1">
                            <ReportMetrics totals={group} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function Kpi({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: "danger" }) {
  return (
    <div>
      <dt className="text-xs font-medium text-brand-700">{label}</dt>
      <dd className={`mt-0.5 font-display text-xl font-semibold tabular-nums ${tone === "danger" ? "text-red-700" : "text-brand-900"}`}>
        {value}
      </dd>
      {detail && <dd className="text-xs text-brand-600">{detail}</dd>}
    </div>
  );
}

function KpiCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-brand-100 bg-white p-4">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-brand-700">{title}</h3>
      <dl className="mt-3 grid grid-cols-2 gap-4">{children}</dl>
    </div>
  );
}

function ReportMetrics({ totals }: { totals: Totals }) {
  const notes = (count: number) => `${number.format(count)} ${count === 1 ? "nota" : "notas"}`;
  const overdueMoney = Number(totals.overdue_amount) > 0;
  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-3">
        <KpiCard title="Participación">
          <Kpi label="Alumnos" value={number.format(totals.students)} />
          <Kpi label="Tiempo activo" value={duration(totals.active_seconds)}
            detail={`${duration(totals.reading_seconds)} de lectura`} />
        </KpiCard>
        <KpiCard title="Rendimiento académico">
          <Kpi label="Prom. por criterio" value={score(totals.criterion_percent)}
            detail={totals.criterion_percent === null ? "Sin notas" : notes(totals.criterion_count)} />
          <Kpi label="Prom. por evaluación" value={score(totals.evaluation_percent)}
            detail={totals.evaluation_percent === null ? "Sin notas" : notes(totals.evaluation_count)} />
        </KpiCard>
        <KpiCard title="Pagos">
          <Kpi label="Saldo pendiente" value={formatMoney(totals.outstanding_amount)} />
          <Kpi label="Saldo vencido" value={formatMoney(totals.overdue_amount)} tone={overdueMoney ? "danger" : undefined}
            detail={`${number.format(totals.overdue_student_months)} meses de atraso acumulados`} />
        </KpiCard>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <ProportionBar title="Entregas de tareas" emptyLabel="Sin tareas con vencimiento en el período."
          segments={[
            { label: "A tiempo", value: totals.on_time, color: "bg-emerald-500" },
            { label: "Con retraso", value: totals.late, color: "bg-amber-400" },
            { label: "Pendientes", value: totals.pending, color: "bg-slate-300" },
            { label: "Vencidas", value: totals.overdue, color: "bg-red-500" },
          ]} />
        <ProportionBar title="Asistencia" emptyLabel="Sin registros de asistencia en el período."
          segments={[
            { label: "Presente", value: totals.attendance_present, color: "bg-emerald-500" },
            { label: "Tardanza", value: totals.attendance_late, color: "bg-amber-400" },
            { label: "Justificada", value: totals.attendance_justified, color: "bg-slate-300" },
            { label: "Ausente", value: totals.attendance_absent, color: "bg-red-500" },
          ]} />
      </div>
      {totals.books.length > 0 && (
        <details className="group rounded-xl border border-brand-100 bg-white">
          <summary className="focus-ring flex cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-brand-900 [&::-webkit-details-marker]:hidden">
            <span>Lectura por libro <span className="font-normal text-brand-700">({totals.books.length})</span></span>
            <ChevronDownIcon className="size-4 text-brand-600 motion-safe:transition-transform group-open:rotate-180" />
          </summary>
          <ul className="space-y-3 border-t border-brand-100 px-4 py-3 text-sm">
            {totals.books.map((book) => (
              <li key={book.id}>
                <div className="flex justify-between gap-3">
                  <span className="break-words text-brand-900">{book.title}</span>
                  <span className="shrink-0 tabular-nums text-brand-700">{duration(book.seconds)}</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-brand-50" aria-hidden="true">
                  <div className="h-full rounded-full bg-brand-600"
                    style={{ width: `${totals.reading_seconds ? (100 * book.seconds) / totals.reading_seconds : 0}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
