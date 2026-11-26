import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../lib/apiClient";
import {
  SEVERITIES,
  SEVERITY_LABELS,
  SEVERITY_PLURAL,
  todayIso,
  type ConductCode,
  type ConductReportCreated,
  type ConductReportPage,
} from "../lib/conduct";
import type { CourseStudent } from "../lib/types";
import { useSchoolPermissions } from "../lib/useSchoolPermissions";
import { ConductReportList } from "./ConductReportList";
import { DatePicker } from "./DatePicker";
import { EmptyState, ErrorState, LoadingState } from "./States";

// Pestaña "Conducta" del curso: quien administra el curso registra faltas de su
// alumnado y ve los casos registrados en este curso. Resolver y anular queda
// para quien tiene conduct:manage (coordinación/administración).
export function ConductSection({ courseId }: { courseId: string }) {
  const { data: permissions } = useSchoolPermissions();
  const canManage = permissions?.permissions.includes("conduct:manage") ?? false;
  const listKey = ["conduct", "reports", { course_id: courseId }];
  const reports = useQuery<ConductReportPage>({
    queryKey: listKey,
    queryFn: async () =>
      (await apiClient.get("/conduct/reports", { params: { course_id: courseId } })).data,
  });

  return (
    <div className="space-y-4">
      <h2 className="font-display text-xl font-semibold text-brand-900">Conducta</h2>
      <ConductReportForm courseId={courseId} invalidate={[listKey]} />

      <section aria-labelledby="course-conduct-history" className="space-y-2">
        <h3 id="course-conduct-history" className="text-base font-semibold text-brand-900">
          Faltas registradas en este curso
        </h3>
        {reports.isLoading && <LoadingState label="Cargando faltas…" />}
        {reports.isError && <ErrorState error={reports.error} />}
        {reports.data && reports.data.items.length === 0 && (
          <EmptyState title="Sin faltas registradas" description="Este curso no tiene casos de conducta." />
        )}
        {reports.data && reports.data.items.length > 0 && (
          <>
            <ConductReportList
              reports={reports.data.items}
              canManage={canManage}
              showStudent
              showCourse={false}
              invalidate={[listKey]}
            />
            {reports.data.total > reports.data.items.length && (
              <p className="text-sm text-slate-600">
                Se muestran los {reports.data.items.length} casos más recientes de {reports.data.total}.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}

function ConductReportForm({ courseId, invalidate }: { courseId: string; invalidate: unknown[][] }) {
  const queryClient = useQueryClient();
  const formId = useId();
  const students = useQuery<CourseStudent[]>({
    queryKey: ["courses", courseId, "students"],
    queryFn: async () => (await apiClient.get(`/courses/${courseId}/students`)).data,
  });
  const codes = useQuery<ConductCode[]>({
    queryKey: ["conduct", "codes"],
    queryFn: async () => (await apiClient.get("/conduct/codes")).data,
  });
  const [studentId, setStudentId] = useState("");
  const [codeId, setCodeId] = useState("");
  const [occurredOn, setOccurredOn] = useState(todayIso);
  const [description, setDescription] = useState("");
  const [result, setResult] = useState<ConductReportCreated | null>(null);

  const applicable = (codes.data ?? []).filter((code) => code.status === "active" && !code.system_key);
  const selected = applicable.find((code) => code.id === codeId);

  const mutation = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post<ConductReportCreated>(`/students/${studentId}/conduct`, {
          code_id: codeId,
          course_id: courseId,
          occurred_on: occurredOn,
          description: description.trim() || null,
        })
      ).data,
    onSuccess: (created) => {
      setResult(created);
      setCodeId("");
      setDescription("");
      for (const key of invalidate) queryClient.invalidateQueries({ queryKey: key });
      queryClient.invalidateQueries({ queryKey: ["students", studentId, "conduct"] });
    },
  });

  const fieldClass =
    "focus-ring mt-1 block min-h-11 w-full rounded-md border border-slate-300 bg-white px-2 text-sm";
  const ready = Boolean(studentId && codeId && occurredOn);

  return (
    <form
      aria-labelledby={`${formId}-title`}
      className="space-y-3 rounded-xl border border-brand-100 bg-white p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) mutation.mutate();
      }}
    >
      <h3 id={`${formId}-title`} className="text-base font-semibold text-brand-900">
        Registrar falta
      </h3>
      {(students.isError || codes.isError) && <ErrorState error={students.error ?? codes.error} />}
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block text-sm font-medium text-brand-900">
          Alumno
          <select
            required
            value={studentId}
            onChange={(event) => {
              setStudentId(event.target.value);
              setResult(null);
            }}
            className={fieldClass}
          >
            <option value="">Selecciona un alumno…</option>
            {students.data?.map((student) => (
              <option key={student.id} value={student.id}>
                {student.display_name ?? student.student_number}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium text-brand-900" htmlFor={`${formId}-date`}>
          Fecha
          <DatePicker id={`${formId}-date`} value={occurredOn} onChange={setOccurredOn} className={fieldClass} />
        </label>
        <label className="block text-sm font-medium text-brand-900 md:col-span-2">
          Falta
          <select
            required
            value={codeId}
            onChange={(event) => {
              setCodeId(event.target.value);
              setResult(null);
            }}
            className={fieldClass}
          >
            <option value="">Selecciona la falta…</option>
            {SEVERITIES.map((severity) => (
              <optgroup key={severity} label={SEVERITY_PLURAL[severity]}>
                {applicable
                  .filter((code) => code.severity === severity)
                  .map((code) => (
                    <option key={code.id} value={code.id}>
                      {code.code} · {code.title}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          {selected?.description && (
            <span className="mt-1 block text-xs font-normal text-slate-600">{selected.description}</span>
          )}
        </label>
        <label className="block text-sm font-medium text-brand-900 md:col-span-2">
          Qué ocurrió (opcional)
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={3}
            maxLength={2000}
            className="focus-ring mt-1 block w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
          />
        </label>
      </div>
      {selected?.severity === "severe" && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
          Es una falta grave: el tutor del alumno recibirá un aviso automático.
        </p>
      )}
      {mutation.isError && <ErrorState error={mutation.error} />}
      <div role="status" aria-live="polite">
        {result && (
          <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
            <p className="font-semibold">Falta registrada: {result.report.code_label}.</p>
            {result.escalations.map((escalation) => (
              <p key={escalation.id}>
                Por acumulación se generó una falta {SEVERITY_LABELS[escalation.severity].toLowerCase()}:{" "}
                {escalation.code_label}.
              </p>
            ))}
          </div>
        )}
      </div>
      <button
        type="submit"
        disabled={!ready || mutation.isPending}
        className="focus-ring inline-flex min-h-11 items-center rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
      >
        {mutation.isPending ? "Registrando…" : "Registrar falta"}
      </button>
    </form>
  );
}
