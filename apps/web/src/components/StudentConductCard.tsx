import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../lib/apiClient";
import { SEVERITIES, SEVERITY_CLASSES, SEVERITY_PLURAL, type StudentConduct } from "../lib/conduct";
import { useSchoolPermissions } from "../lib/useSchoolPermissions";
import { ConductReportList } from "./ConductReportList";
import { EmptyState, ErrorState, LoadingState } from "./States";

// Historial de conducta de un alumno con conteo por gravedad. Lo ven
// administración, el docente que comparte curso, el tutor vinculado y el propio
// alumno (`mine`: sin studentId, usa /me/conduct). Los casos anulados solo los
// ve el personal.
export function StudentConductCard({ studentId, mine = false }: { studentId?: string; mine?: boolean }) {
  const { data: permissions } = useSchoolPermissions();
  const canManage = !mine && (permissions?.permissions.includes("conduct:manage") ?? false);
  const queryKey = mine ? ["me", "conduct"] : ["students", studentId, "conduct"];
  const conduct = useQuery<StudentConduct>({
    queryKey,
    queryFn: async () => (await apiClient.get(mine ? "/me/conduct" : `/students/${studentId}/conduct`)).data,
    enabled: mine || Boolean(studentId),
  });

  // Los avisos de falta grave enlazan a ?tab=conducta: se lleva la vista a esta tarjeta.
  const [searchParams] = useSearchParams();
  const ref = useRef<HTMLElement>(null);
  const focusHere = searchParams.get("tab") === "conducta";
  useEffect(() => {
    if (focusHere && conduct.isSuccess) ref.current?.scrollIntoView({ block: "start" });
  }, [focusHere, conduct.isSuccess]);

  return (
    <section ref={ref} id="conducta" aria-labelledby="student-conduct-title" className="space-y-3">
      <h2 id="student-conduct-title" className="text-base font-semibold text-brand-900">
        Conducta
      </h2>
      {conduct.isLoading && <LoadingState label="Cargando conducta…" />}
      {conduct.isError && <ErrorState error={conduct.error} />}
      {conduct.data && (
        <>
          <dl className="grid grid-cols-3 gap-2">
            {SEVERITIES.map((severity) => (
              <div
                key={severity}
                className={`rounded-xl px-3 py-2 ring-1 ring-inset ${SEVERITY_CLASSES[severity]}`}
              >
                <dt className="text-xs font-medium">{SEVERITY_PLURAL[severity]}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{conduct.data.counts[severity]}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-slate-600">
            Tres faltas leves se convierten en una media y tres medias en una grave.
          </p>
          {conduct.data.reports.length === 0 ? (
            <EmptyState title="Sin faltas registradas" />
          ) : (
            <ConductReportList
              reports={conduct.data.reports}
              canManage={canManage}
              invalidate={[queryKey, ["conduct", "reports"]]}
            />
          )}
        </>
      )}
    </section>
  );
}
