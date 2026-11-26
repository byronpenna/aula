import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../lib/apiClient";
import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_STATUS_CLASSES,
  ATTENDANCE_STATUS_LABELS,
  type AttendanceForDate,
  type AttendanceStatus,
} from "../lib/attendance";
import { DatePicker } from "./DatePicker";
import { EmptyState, ErrorState, LoadingState } from "./States";
import { StudentAvatar } from "./StudentAvatar";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

interface Draft {
  status: AttendanceStatus;
  justification: string;
}

// Asistencia por clase (docs/MEJORAS_PENDIENTES.md, ítem 1): a diferencia de la
// cuadrícula de notas (CourseGradesSection), el backend toma la asistencia de
// toda la fecha en una sola solicitud (PUT .../attendance/{fecha} con todos los
// alumnos), así que se edita en borrador local y se confirma con un botón
// "Guardar asistencia" en vez de autoguardar celda por celda.
export function AttendanceSection({ courseId }: { courseId: string }) {
  const [date, setDate] = useState(today);

  const queryKey = ["courses", courseId, "attendance", date];
  const { data, isLoading, error } = useQuery<AttendanceForDate>({
    queryKey,
    queryFn: async () => (await apiClient.get(`/courses/${courseId}/attendance/${date}`)).data,
    enabled: Boolean(courseId && date),
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-xl font-semibold text-brand-900">Asistencia</h2>
        <label className="flex items-center gap-2 text-sm font-medium">
          Fecha
          <DatePicker
            value={date}
            onChange={setDate}
            className="focus-ring rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
          />
        </label>
      </div>

      {isLoading && <LoadingState label="Cargando asistencia…" />}
      {error && <ErrorState error={error} />}

      {data && data.students.length === 0 && (
        <EmptyState
          title="Sin estudiantes matriculados"
          description="Matricula alumnos en este curso antes de tomar asistencia."
        />
      )}

      {/* `key` fuerza un remonte (y por lo tanto un borrador local nuevo) cada vez
          que cambia la fecha o llega una respuesta distinta del servidor, en vez
          de sincronizar el borrador con un efecto. */}
      {data && data.students.length > 0 && (
        <AttendanceGrid
          key={`${courseId}:${date}:${data.session_id ?? "new"}`}
          courseId={courseId}
          date={date}
          queryKey={queryKey}
          students={data.students}
        />
      )}
    </div>
  );
}

function AttendanceGrid({
  courseId,
  date,
  queryKey,
  students,
}: {
  courseId: string;
  date: string;
  queryKey: unknown[];
  students: AttendanceForDate["students"];
}) {
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => {
    const initial: Record<string, Draft> = {};
    for (const student of students) {
      initial[student.student_id] = {
        status: student.status ?? "present",
        justification: student.justification ?? "",
      };
    }
    return initial;
  });
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const saveMutation = useMutation({
    mutationFn: async () =>
      (
        await apiClient.put(`/courses/${courseId}/attendance/${date}`, {
          records: Object.entries(drafts).map(([student_id, draft]) => ({
            student_id,
            status: draft.status,
            justification: draft.status === "justified" ? draft.justification || null : null,
          })),
        })
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      setSavedAt(Date.now());
    },
  });

  function setStatus(studentId: string, status: AttendanceStatus) {
    setSavedAt(null);
    setDrafts((prev) => ({ ...prev, [studentId]: { ...prev[studentId], status } }));
  }

  function setJustification(studentId: string, justification: string) {
    setSavedAt(null);
    setDrafts((prev) => ({ ...prev, [studentId]: { ...prev[studentId], justification } }));
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-brand-100 bg-white">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100 bg-brand-50/40">
              <th className="sticky left-0 z-10 bg-brand-50/40 px-3 py-2 text-left text-xs font-medium text-brand-700">
                Alumno
              </th>
              <th className="px-3 py-2 text-left text-xs font-medium text-brand-700">Estado</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-brand-700">
                Justificación
              </th>
            </tr>
          </thead>
          <tbody>
            {students.map((student) => {
              const name = student.display_name ?? "Sin nombre registrado";
              const draft = drafts[student.student_id];
              return (
                <tr key={student.student_id} className="border-b border-slate-100">
                  <td className="sticky left-0 z-10 bg-white px-3 py-2">
                    <div className="flex items-center gap-2">
                      <StudentAvatar photoFileId={null} name={name} size="h-7 w-7" />
                      <span className="truncate text-sm font-medium text-brand-900" title={name}>
                        {name}
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div
                      className="flex flex-wrap gap-1"
                      role="group"
                      aria-label={`Estado de asistencia de ${name}`}
                    >
                      {ATTENDANCE_STATUSES.map((status) => (
                        <button
                          key={status}
                          type="button"
                          aria-pressed={draft.status === status}
                          onClick={() => setStatus(student.student_id, status)}
                          className={`focus-ring rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${
                            draft.status === status
                              ? ATTENDANCE_STATUS_CLASSES[status]
                              : "bg-white text-slate-500 ring-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          {ATTENDANCE_STATUS_LABELS[status]}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {draft.status === "justified" && (
                      <input
                        type="text"
                        value={draft.justification}
                        onChange={(e) => setJustification(student.student_id, e.target.value)}
                        placeholder="Motivo de la justificación"
                        aria-label={`Justificación de ${name}`}
                        className="focus-ring w-full rounded-md border border-slate-300 px-2 py-1 text-sm"
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {saveMutation.isError && <ErrorState error={saveMutation.error} />}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => saveMutation.mutate()}
          disabled={saveMutation.isPending}
          className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {saveMutation.isPending ? "Guardando…" : "Guardar asistencia"}
        </button>
        {savedAt && <p className="text-sm text-emerald-700">Asistencia guardada.</p>}
      </div>
    </div>
  );
}
