import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { DatePicker } from "../components/DatePicker";
import { ReportNavigation } from "../components/ReportNavigation";
import {
  BarList,
  ChartCard,
  ColumnChart,
  DataTable,
  LineChart,
  StackedBars,
  type TimePoint,
} from "../components/ReportCharts";
import { SERIES_COLORS, STATUS_COLORS } from "../lib/chartColors";
import { FilterSelect, RefreshingHint, reportInputClass, reportLabelClass } from "../components/ReportUi";
import { EmptyState, ErrorState, LoadingState } from "../components/States";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import { formatMoney } from "../lib/money";
import { useReportOptions } from "../lib/reportFilters";

type GroupBy = "year" | "grade" | "course";
type Preset = "30" | "90" | "year" | "custom";

interface Totals {
  key: string;
  label: string;
  students: number;
  active_seconds: number;
  criterion_percent: string | null;
  evaluation_percent: string | null;
  on_time: number;
  late: number;
  overdue: number;
  pending: number;
  overdue_amount: string;
  attendance_present: number;
  attendance_absent: number;
  attendance_late: number;
  attendance_justified: number;
}

interface SeriesPoint {
  start: string;
  end: string;
  active_seconds: number;
  on_time: number;
  late: number;
  overdue: number;
  pending: number;
  attendance_present: number;
  attendance_absent: number;
  attendance_late: number;
  attendance_justified: number;
}

const PRESETS: { key: Preset; label: string }[] = [
  { key: "30", label: "Últimos 30 días" },
  { key: "90", label: "Últimos 90 días" },
  { key: "year", label: "Este año" },
  { key: "custom", label: "Personalizado" },
];

const GROUP_LABELS: Record<GroupBy, string> = { grade: "grado", course: "curso", year: "año académico" };

type MetricKey = "attendance" | "evaluation" | "criterion" | "overdue" | "active" | "debt";
const METRICS: { key: MetricKey; label: string }[] = [
  { key: "attendance", label: "Asistencia" },
  { key: "evaluation", label: "Prom. evaluaciones" },
  { key: "criterion", label: "Prom. por criterio" },
  { key: "overdue", label: "Entregas vencidas" },
  { key: "active", label: "Tiempo activo" },
  { key: "debt", label: "Saldo vencido" },
];

const percent = new Intl.NumberFormat("es-SV", { style: "percent", maximumFractionDigits: 0 });
const hours = new Intl.NumberFormat("es-SV", { maximumFractionDigits: 1 });
const shortDate = new Intl.DateTimeFormat("es-SV", { day: "numeric", month: "short", timeZone: "UTC" });
const monthYear = new Intl.DateTimeFormat("es-SV", { month: "short", year: "numeric", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("es-SV", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function isoDaysAgo(days: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function presetRange(preset: Exclude<Preset, "custom">) {
  const through = isoDaysAgo(0);
  if (preset === "year") return { from: `${through.slice(0, 4)}-01-01`, through };
  return { from: isoDaysAgo(Number(preset) - 1), through };
}

function attendanceRate(t: Pick<Totals, "attendance_present" | "attendance_absent" | "attendance_late" | "attendance_justified">) {
  const total = t.attendance_present + t.attendance_absent + t.attendance_late + t.attendance_justified;
  return total === 0 ? null : (100 * t.attendance_present) / total;
}

// Entregas a tiempo sobre las que ya vencieron o se entregaron: las pendientes
// (todavía no vencen) no cuentan ni a favor ni en contra.
function onTimeRate(t: Pick<Totals, "on_time" | "late" | "overdue">) {
  const total = t.on_time + t.late + t.overdue;
  return total === 0 ? null : (100 * t.on_time) / total;
}

function durationHours(seconds: number) {
  return `${hours.format(seconds / 3600)} h`;
}

function metricValue(metric: MetricKey, t: Totals): number | null {
  switch (metric) {
    case "attendance": return attendanceRate(t);
    case "evaluation": return t.evaluation_percent === null ? null : Number(t.evaluation_percent);
    case "criterion": return t.criterion_percent === null ? null : Number(t.criterion_percent);
    case "overdue": return t.overdue;
    case "active": return t.active_seconds;
    case "debt": return Number(t.overdue_amount);
  }
}

function metricFormat(metric: MetricKey): (value: number) => string {
  switch (metric) {
    case "attendance":
    case "evaluation":
    case "criterion":
      return (value) => percent.format(value / 100);
    case "overdue": return (value) => String(Math.round(value));
    case "active": return durationHours;
    case "debt": return (value) => formatMoney(value.toFixed(2));
  }
}

export function ReportChartsPage() {
  const { activeSchoolId, me } = useAuth();
  if (!activeSchoolId || !me) return null;
  return <ReportCharts key={activeSchoolId + me.id} schoolId={activeSchoolId} userId={me.id} />;
}

function ReportCharts({ schoolId, userId }: { schoolId: string; userId: string }) {
  const [preset, setPreset] = useState<Preset>("90");
  const [custom, setCustom] = useState(() => presetRange("90"));
  const [groupBy, setGroupBy] = useState<GroupBy>("grade");
  const [scope, setScope] = useState({ year_id: "", grade_id: "", course_id: "" });
  const [metric, setMetric] = useState<MetricKey>("attendance");
  const [distribution, setDistribution] = useState<"deliveries" | "attendance">("deliveries");

  const range = preset === "custom" ? custom : presetRange(preset);
  const days = (Date.parse(range.through) - Date.parse(range.from)) / 86_400_000;
  const rangeError =
    !range.from || !range.through || !Number.isFinite(days)
      ? "Completa ambas fechas del período."
      : days < 0
      ? "La fecha final debe ser igual o posterior a la inicial."
      : days >= 366
        ? "El rango puede abarcar como máximo 366 días."
        : "";

  const options = useReportOptions(schoolId, userId);
  const params = {
    school_id: schoolId,
    from_date: range.from,
    through_date: range.through,
    ...Object.fromEntries(Object.entries(scope).filter(([, value]) => value !== "")),
  };
  const enabled = options.isSuccess && !rangeError;

  // Los filtros aplican al instante; al recargar se conserva la gráfica anterior
  // atenuada en vez de un esqueleto (sin saltos de diseño).
  const report = useQuery({
    queryKey: ["reports", "charts", "consolidated", userId, params, groupBy],
    queryFn: async ({ signal }) =>
      (await apiClient.get<{ total: Totals; groups: Totals[] }>("/reports/consolidated", {
        signal, params: { ...params, group_by: groupBy },
      })).data,
    enabled,
    placeholderData: keepPreviousData,
  });
  const series = useQuery({
    queryKey: ["reports", "charts", "series", userId, params],
    queryFn: async ({ signal }) =>
      (await apiClient.get<{ interval: "week" | "month"; points: SeriesPoint[] }>(
        "/reports/consolidated/series", { signal, params },
      )).data,
    enabled,
    placeholderData: keepPreviousData,
  });

  const fetching = report.isFetching || series.isFetching;
  const timePoints: TimePoint[] = (series.data?.points ?? []).map((point) =>
    series.data?.interval === "month"
      ? {
          label: monthYear.format(new Date(point.start)),
          detail: `${longDate.format(new Date(point.start))} – ${longDate.format(new Date(point.end))}`,
        }
      : {
          label: shortDate.format(new Date(point.start)),
          detail: `Semana del ${longDate.format(new Date(point.start))} al ${longDate.format(new Date(point.end))}`,
        },
  );
  const groups = report.data?.groups ?? [];
  const metricFmt = metricFormat(metric);
  const metricRows = groups
    .map((group) => ({ key: group.key, label: group.label, value: metricValue(metric, group) }))
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const isPercentMetric = metric === "attendance" || metric === "evaluation" || metric === "criterion";

  return (
    <div className="space-y-6">
      <ReportNavigation />

      {options.isLoading && <LoadingState label="Cargando filtros…" />}
      {options.isError && <ErrorState error={options.error} />}
      {options.data && (
        <section aria-label="Filtros de las gráficas" className="rounded-2xl border border-brand-100 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-end gap-3">
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-brand-900">Período</legend>
              <div className="inline-flex flex-wrap gap-1 rounded-xl bg-brand-50 p-1 ring-1 ring-inset ring-brand-100">
                {PRESETS.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={preset === option.key}
                    onClick={() => {
                      if (option.key === "custom" && preset !== "custom") setCustom(range);
                      setPreset(option.key);
                    }}
                    className={`focus-ring min-h-9 rounded-lg px-3 text-sm font-medium ${
                      preset === option.key ? "bg-white text-brand-900 shadow-sm ring-1 ring-brand-100" : "text-brand-700 hover:text-brand-900"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </fieldset>
            {preset === "custom" && (
              <>
                <label className={`${reportLabelClass} w-40`}>
                  Desde
                  <DatePicker className={reportInputClass} value={custom.from}
                    onChange={(from) => setCustom((value) => ({ ...value, from }))} />
                </label>
                <label className={`${reportLabelClass} w-40`}>
                  Hasta
                  <DatePicker className={reportInputClass} value={custom.through}
                    onChange={(through) => setCustom((value) => ({ ...value, through }))} />
                </label>
              </>
            )}
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <FilterSelect label="Año académico" value={scope.year_id} options={options.data.years}
              onChange={(year_id) => setScope((value) => ({ ...value, year_id }))} />
            <FilterSelect label="Grado" value={scope.grade_id} options={options.data.grades} allLabel="Todos los grados"
              onChange={(grade_id) => setScope((value) => ({ ...value, grade_id }))} />
            <FilterSelect label="Curso" value={scope.course_id} options={options.data.courses} allLabel="Todos los cursos"
              onChange={(course_id) => setScope((value) => ({ ...value, course_id }))} />
            <label className={reportLabelClass}>
              Comparar por
              <select className={reportInputClass} value={groupBy} onChange={(event) => setGroupBy(event.target.value as GroupBy)}>
                <option value="grade">Grado</option>
                <option value="course">Curso</option>
                <option value="year">Año académico</option>
              </select>
            </label>
          </div>
          {rangeError && <p role="alert" className="mt-3 text-sm text-red-700">{rangeError}</p>}
        </section>
      )}

      <div className="flex min-h-6 flex-wrap items-center gap-3">
        {report.data && !rangeError && (
          <p className="text-sm text-brand-700">
            {report.data.total.students} {report.data.total.students === 1 ? "alumno" : "alumnos"} ·{" "}
            {longDate.format(new Date(range.from))} – {longDate.format(new Date(range.through))}
          </p>
        )}
        <RefreshingHint active={fetching && Boolean(report.data)} />
      </div>

      {(report.isError || series.isError) && <ErrorState error={report.error ?? series.error} />}
      {(report.isLoading || series.isLoading) && <LoadingState label="Calculando gráficas…" />}

      {report.data && report.data.total.students === 0 && (
        <EmptyState title="No hay alumnos con estos filtros" description="Amplía el período o quita algún filtro." />
      )}

      {report.data && series.data && report.data.total.students > 0 && (
        <div className="space-y-5">
          <h2 className="font-display text-lg font-semibold text-brand-900">
            Tendencia {series.data.interval === "week" ? "semanal" : "mensual"}
          </h2>
          <div className="grid min-w-0 gap-5 xl:grid-cols-2">
            <ChartCard
              title="Asistencia y entregas a tiempo"
              subtitle="Porcentaje por intervalo. Las tareas pendientes que aún no vencen no cuentan."
              dimmed={fetching}
              table={
                <DataTable
                  caption="Asistencia y entregas a tiempo por intervalo"
                  columns={["Intervalo", "Asistencia", "Entregas a tiempo"]}
                  rows={series.data.points.map((point, i) => [
                    timePoints[i].detail,
                    attendanceRate(point) === null ? "Sin datos" : percent.format((attendanceRate(point) as number) / 100),
                    onTimeRate(point) === null ? "Sin datos" : percent.format((onTimeRate(point) as number) / 100),
                  ])}
                />
              }
            >
              <LineChart
                ariaLabel="Asistencia y entregas a tiempo por intervalo. Usa las flechas para recorrer los valores."
                points={timePoints}
                format={(value) => percent.format(value / 100)}
                series={[
                  { name: "Asistencia", color: SERIES_COLORS[0], values: series.data.points.map(attendanceRate) },
                  { name: "Entregas a tiempo", color: SERIES_COLORS[1], values: series.data.points.map(onTimeRate) },
                ]}
              />
            </ChartCard>
            <ChartCard
              title="Tiempo activo en el aula"
              subtitle="Horas de actividad de los alumnos por intervalo."
              dimmed={fetching}
              table={
                <DataTable
                  caption="Tiempo activo por intervalo"
                  columns={["Intervalo", "Horas"]}
                  rows={series.data.points.map((point, i) => [timePoints[i].detail, durationHours(point.active_seconds)])}
                />
              }
            >
              <ColumnChart
                ariaLabel="Horas de actividad por intervalo. Usa las flechas para recorrer los valores."
                points={timePoints}
                values={series.data.points.map((point) => point.active_seconds / 3600)}
                format={(value) => `${hours.format(value)} h`}
                axisFormat={(value) => `${hours.format(value)} h`}
              />
            </ChartCard>
          </div>

          <h2 className="pt-2 font-display text-lg font-semibold text-brand-900">
            Comparación por {GROUP_LABELS[groupBy]}
          </h2>
          <div className="grid min-w-0 gap-5 xl:grid-cols-2">
            <ChartCard
              title={METRICS.find((m) => m.key === metric)?.label ?? ""}
              subtitle={`Ordenado de mayor a menor. ${metric === "evaluation" || metric === "criterion" || metric === "debt" ? "No depende del período." : "En el período elegido."}`}
              dimmed={fetching}
              actions={
                <label className="flex items-center gap-2 text-xs font-medium text-brand-700">
                  <span className="sr-only sm:not-sr-only">Indicador</span>
                  <select
                    value={metric}
                    onChange={(event) => setMetric(event.target.value as MetricKey)}
                    className="focus-ring min-h-9 rounded-full border border-brand-200 bg-white px-3 text-xs font-medium text-brand-900"
                  >
                    {METRICS.map((option) => (
                      <option key={option.key} value={option.key}>{option.label}</option>
                    ))}
                  </select>
                </label>
              }
              table={
                <DataTable
                  caption={`${METRICS.find((m) => m.key === metric)?.label} por ${GROUP_LABELS[groupBy]}`}
                  columns={[GROUP_LABELS[groupBy][0].toUpperCase() + GROUP_LABELS[groupBy].slice(1), METRICS.find((m) => m.key === metric)?.label ?? ""]}
                  rows={metricRows.map((row) => [row.label, row.value === null ? "Sin datos" : metricFmt(row.value)])}
                />
              }
            >
              {metricRows.length === 0 ? (
                <p className="text-sm text-brand-700">No hay grupos para comparar.</p>
              ) : (
                <BarList rows={metricRows} format={metricFmt} max={isPercentMetric ? 100 : undefined} />
              )}
            </ChartCard>
            <ChartCard
              title={distribution === "deliveries" ? "Estado de las entregas" : "Registros de asistencia"}
              subtitle="Proporción de cada estado dentro del grupo, en el período elegido."
              dimmed={fetching}
              actions={
                <div className="inline-flex rounded-full bg-brand-50 p-0.5 ring-1 ring-inset ring-brand-100">
                  {(["deliveries", "attendance"] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={distribution === option}
                      onClick={() => setDistribution(option)}
                      className={`focus-ring min-h-8 rounded-full px-3 text-xs font-medium ${
                        distribution === option ? "bg-white text-brand-900 shadow-sm" : "text-brand-700"
                      }`}
                    >
                      {option === "deliveries" ? "Entregas" : "Asistencia"}
                    </button>
                  ))}
                </div>
              }
              table={
                distribution === "deliveries" ? (
                  <DataTable
                    caption="Estado de las entregas por grupo"
                    columns={["Grupo", "A tiempo", "Con retraso", "Pendientes", "Vencidas"]}
                    rows={groups.map((g) => [g.label, g.on_time, g.late, g.pending, g.overdue])}
                  />
                ) : (
                  <DataTable
                    caption="Registros de asistencia por grupo"
                    columns={["Grupo", "Presente", "Tardanza", "Justificada", "Ausente"]}
                    rows={groups.map((g) => [g.label, g.attendance_present, g.attendance_late, g.attendance_justified, g.attendance_absent])}
                  />
                )
              }
            >
              {distribution === "deliveries" ? (
                <StackedBars
                  emptyLabel="Sin tareas con vencimiento"
                  segments={[
                    { label: "A tiempo", color: STATUS_COLORS.good },
                    { label: "Con retraso", color: STATUS_COLORS.warning },
                    { label: "Pendientes", color: STATUS_COLORS.neutral },
                    { label: "Vencidas", color: STATUS_COLORS.critical },
                  ]}
                  rows={groups.map((g) => ({ key: g.key, label: g.label, values: [g.on_time, g.late, g.pending, g.overdue] }))}
                />
              ) : (
                <StackedBars
                  emptyLabel="Sin registros de asistencia"
                  segments={[
                    { label: "Presente", color: STATUS_COLORS.good },
                    { label: "Tardanza", color: STATUS_COLORS.warning },
                    { label: "Justificada", color: STATUS_COLORS.neutral },
                    { label: "Ausente", color: STATUS_COLORS.critical },
                  ]}
                  rows={groups.map((g) => ({
                    key: g.key, label: g.label,
                    values: [g.attendance_present, g.attendance_late, g.attendance_justified, g.attendance_absent],
                  }))}
                />
              )}
            </ChartCard>
          </div>
        </div>
      )}
    </div>
  );
}
