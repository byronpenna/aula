import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../lib/apiClient";
import {
  SEVERITY_CLASSES,
  SEVERITY_LABELS,
  STATUS_LABELS,
  type ConductMeasure,
  type ConductReport,
  type ConductSeverity,
} from "../lib/conduct";
import { formatDateOnly, formatDateTime } from "../lib/dates";
import { ErrorState } from "./States";

export function SeverityBadge({ severity }: { severity: ConductSeverity }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${SEVERITY_CLASSES[severity]}`}
    >
      {SEVERITY_LABELS[severity]}
    </span>
  );
}

const STATUS_CLASSES = {
  open: "text-brand-700",
  resolved: "text-emerald-700",
  voided: "text-slate-500 line-through decoration-slate-400",
} as const;

// Lista de casos de conducta. `canManage` (permiso conduct:manage) habilita
// resolver con una medida del catálogo y anular con motivo; `invalidate` son las
// consultas que se refrescan después de cada acción.
export function ConductReportList({
  reports,
  canManage = false,
  showStudent = false,
  showCourse = true,
  invalidate = [],
}: {
  reports: ConductReport[];
  canManage?: boolean;
  showStudent?: boolean;
  showCourse?: boolean;
  invalidate?: unknown[][];
}) {
  return (
    <ul className="divide-y divide-brand-100 overflow-hidden rounded-xl border border-brand-100 bg-white">
      {reports.map((report) => (
        <ConductReportItem
          key={report.id}
          report={report}
          canManage={canManage}
          showStudent={showStudent}
          showCourse={showCourse}
          invalidate={invalidate}
        />
      ))}
    </ul>
  );
}

function ConductReportItem({
  report,
  canManage,
  showStudent,
  showCourse,
  invalidate,
}: {
  report: ConductReport;
  canManage: boolean;
  showStudent: boolean;
  showCourse: boolean;
  invalidate: unknown[][];
}) {
  const [action, setAction] = useState<"resolve" | "void" | null>(null);
  const voided = report.status === "voided";

  return (
    <li className={`space-y-2 p-4 ${voided ? "bg-slate-50" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={report.severity} />
            <span className={`text-xs font-semibold ${STATUS_CLASSES[report.status]}`}>
              {STATUS_LABELS[report.status]}
            </span>
            {report.source === "automatic" && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                Por acumulación
              </span>
            )}
          </div>
          <p className={`font-medium text-brand-900 ${voided ? "line-through decoration-slate-400" : ""}`}>
            {report.code_label}
          </p>
          <p className="text-sm text-slate-600">
            {formatDateOnly(report.occurred_on)}
            {showStudent && report.student_name && (
              <>
                {" · "}
                <Link
                  to={`/students/${report.student_id}`}
                  className="focus-ring rounded font-medium text-brand-700 hover:underline"
                >
                  {report.student_name}
                </Link>
              </>
            )}
            {showCourse && report.course_name && ` · ${report.course_name}`}
            {report.reported_by_name && report.source === "manual" &&
              ` · Registró ${report.reported_by_name}`}
          </p>
        </div>
        {canManage && report.status === "open" && action === null && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="admin-row-action focus-ring" onClick={() => setAction("resolve")}>
              Resolver
            </button>
            <button type="button" className="admin-row-action focus-ring" onClick={() => setAction("void")}>
              Anular
            </button>
          </div>
        )}
        {canManage && report.status === "resolved" && action === null && (
          <button type="button" className="admin-row-action focus-ring" onClick={() => setAction("void")}>
            Anular
          </button>
        )}
      </div>

      {report.description && (
        <p className="whitespace-pre-line break-words text-sm text-slate-700">{report.description}</p>
      )}
      {report.status === "resolved" && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <span className="font-semibold">Medida:</span> {report.measure_name}
          {report.resolution_notes && ` — ${report.resolution_notes}`}
          {report.resolved_at && (
            <span className="block text-xs text-emerald-800">{formatDateTime(report.resolved_at)}</span>
          )}
        </p>
      )}
      {voided && report.void_reason && (
        <p className="text-sm text-slate-600">
          <span className="font-semibold">Motivo de anulación:</span> {report.void_reason}
        </p>
      )}

      {action === "resolve" && (
        <ResolveForm report={report} invalidate={invalidate} onDone={() => setAction(null)} />
      )}
      {action === "void" && (
        <VoidForm report={report} invalidate={invalidate} onDone={() => setAction(null)} />
      )}
    </li>
  );
}

function useRefresh(invalidate: unknown[][]) {
  const queryClient = useQueryClient();
  return () => {
    for (const key of invalidate) queryClient.invalidateQueries({ queryKey: key });
  };
}

function ResolveForm({
  report,
  invalidate,
  onDone,
}: {
  report: ConductReport;
  invalidate: unknown[][];
  onDone: () => void;
}) {
  const refresh = useRefresh(invalidate);
  const measures = useQuery<ConductMeasure[]>({
    queryKey: ["conduct", "measures"],
    queryFn: async () => (await apiClient.get("/conduct/measures")).data,
  });
  const [measureId, setMeasureId] = useState("");
  const [notes, setNotes] = useState("");
  const mutation = useMutation({
    mutationFn: async () =>
      (await apiClient.post(`/conduct/reports/${report.id}/resolve`, { measure_id: measureId, notes: notes || null }))
        .data,
    onSuccess: () => {
      refresh();
      onDone();
    },
  });
  const active = measures.data?.filter((measure) => measure.status === "active") ?? [];

  return (
    <form
      className="space-y-2 rounded-lg border border-brand-100 bg-brand-50/40 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (measureId) mutation.mutate();
      }}
    >
      <label className="block text-sm font-medium text-brand-900">
        Medida aplicada
        <select
          required
          value={measureId}
          onChange={(event) => setMeasureId(event.target.value)}
          className="focus-ring mt-1 block min-h-11 w-full rounded-md border border-slate-300 bg-white px-2 text-sm"
        >
          <option value="">Selecciona una medida…</option>
          {active.map((measure) => (
            <option key={measure.id} value={measure.id}>
              {measure.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm font-medium text-brand-900">
        Observaciones (opcional)
        <textarea
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          rows={2}
          maxLength={2000}
          className="focus-ring mt-1 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
        />
      </label>
      {mutation.isError && <ErrorState error={mutation.error} />}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!measureId || mutation.isPending}
          className="focus-ring inline-flex min-h-11 items-center rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {mutation.isPending ? "Guardando…" : "Marcar como resuelto"}
        </button>
        <button type="button" className="admin-row-action focus-ring" onClick={onDone}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function VoidForm({
  report,
  invalidate,
  onDone,
}: {
  report: ConductReport;
  invalidate: unknown[][];
  onDone: () => void;
}) {
  const refresh = useRefresh(invalidate);
  const [reason, setReason] = useState("");
  const mutation = useMutation({
    mutationFn: async () =>
      (await apiClient.post(`/conduct/reports/${report.id}/void`, { reason })).data,
    onSuccess: () => {
      refresh();
      onDone();
    },
  });
  const accumulated = report.escalated_into_id !== null;

  return (
    <form
      className="space-y-2 rounded-lg border border-red-200 bg-red-50/50 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim().length >= 3) mutation.mutate();
      }}
    >
      {accumulated && (
        <p className="text-sm text-red-900">
          Esta falta forma parte de una acumulación. Al anularla también se anula la falta generada
          por acumulación y las demás faltas vuelven a contar.
        </p>
      )}
      {report.source === "automatic" && (
        <p className="text-sm text-red-900">
          Al anular una falta por acumulación, las faltas que la originaron no vuelven a contar.
        </p>
      )}
      <label className="block text-sm font-medium text-brand-900">
        Motivo de la anulación
        <input
          required
          minLength={3}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          className="focus-ring mt-1 block min-h-11 w-full rounded-md border border-slate-300 bg-white px-2 text-sm"
        />
      </label>
      {mutation.isError && <ErrorState error={mutation.error} />}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={reason.trim().length < 3 || mutation.isPending}
          className="focus-ring inline-flex min-h-11 items-center rounded-lg bg-red-700 px-4 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60"
        >
          {mutation.isPending ? "Anulando…" : "Anular caso"}
        </button>
        <button type="button" className="admin-row-action focus-ring" onClick={onDone}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
