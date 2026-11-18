import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import type {
  Course,
  CourseStudent,
  CriterionGrade,
  GradingPeriod,
  LinkedStudent,
  Permissions,
  Rubric,
  RubricCriterion,
} from "../lib/types";
import { EmptyState, ErrorState, LoadingState } from "./States";
import { StudentAvatar } from "./StudentAvatar";

// Notas del curso (pestaña nueva, sección de Academia de notas): mismo tab para
// las 3 audiencias (app/modules/grading en el backend) — quien tiene
// `grade:record` ve la cuadrícula editable y publica con `grade:publish`;
// alumno/tutor (`course:read`) solo ven, de solo lectura, lo que ya se publicó
// (el backend ya filtra esto, nunca se decide acá qué fila mostrar). La
// rúbrica cuelga de la materia-grado del curso, no del curso mismo (ver
// RubricPanel en AcademicsAdminPage.tsx) — por eso se resuelve con el período
// elegido, no con el curso solo.
export function pickDefaultPeriodId(periods: GradingPeriod[]): string {
  const today = new Date().toISOString().slice(0, 10);
  const current = periods.find((p) => p.starts_on <= today && today <= p.ends_on);
  return (current ?? periods[0])?.id ?? "";
}

// En El Salvador la nota siempre se registra en escala 0-10, sin importar
// cuánto pese ese criterio dentro de la rúbrica (sección "Riesgos conocidos"
// de docs/IMPLEMENTATION_STATUS.md): un 10 en un criterio que vale 60 puntos
// son los 60 puntos completos; un 5 son 30 (el 50% de esos 60). El backend
// sigue almacenando y validando puntos reales (0..max_points, ver
// app/modules/grading/service.py::record_criterion_grade) — la conversión
// vive solo acá, en la capa de captura/consulta.
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
export function pointsToNota(points: number, maxPoints: number): number {
  return maxPoints === 0 ? 0 : round2((points / maxPoints) * 10);
}
export function notaToPoints(nota: number, maxPoints: number): number {
  return round2((nota / 10) * maxPoints);
}

export function CourseGradesSection({ courseId }: { courseId: string }) {
  const { me, activeSchoolId } = useAuth();
  const roles = me?.memberships.find((m) => m.school_id === activeSchoolId)?.roles ?? [];
  const isGuardian = roles.includes("guardian");

  const { data: permissions, isLoading: isLoadingPermissions } = useQuery<Permissions>({
    queryKey: ["me", "permissions"],
    queryFn: async () => (await apiClient.get("/me/permissions")).data,
  });
  const canRecord = permissions?.permissions.includes("grade:record") ?? false;
  const canPublish = permissions?.permissions.includes("grade:publish") ?? false;

  const course = useQuery<Course>({
    queryKey: ["courses", courseId],
    queryFn: async () => (await apiClient.get(`/courses/${courseId}`)).data,
  });

  const periods = useQuery<GradingPeriod[]>({
    queryKey: ["grading-periods"],
    queryFn: async () => (await apiClient.get("/grading-periods")).data,
  });
  const eligiblePeriods = useMemo(
    () => periods.data?.filter((p) => p.academic_year_id === course.data?.academic_year_id) ?? [],
    [periods.data, course.data?.academic_year_id],
  );

  const [periodId, setPeriodId] = useState("");
  const activePeriodId = periodId || pickDefaultPeriodId(eligiblePeriods);
  const activePeriod = eligiblePeriods.find((p) => p.id === activePeriodId) ?? null;

  const rubric = useQuery<Rubric | null>({
    queryKey: ["courses", courseId, "grading-periods", activePeriodId, "rubric"],
    queryFn: async () =>
      (await apiClient.get(`/courses/${courseId}/grading-periods/${activePeriodId}/rubric`)).data,
    enabled: Boolean(activePeriodId),
  });

  const criteria = useQuery<RubricCriterion[]>({
    queryKey: ["rubric-criteria", rubric.data?.id],
    queryFn: async () => (await apiClient.get(`/rubrics/${rubric.data!.id}/criteria`)).data,
    enabled: Boolean(rubric.data),
  });

  const grades = useQuery<CriterionGrade[]>({
    queryKey: ["courses", courseId, "grading-periods", activePeriodId, "grades"],
    queryFn: async () =>
      (await apiClient.get(`/courses/${courseId}/grading-periods/${activePeriodId}/grades`)).data,
    enabled: Boolean(activePeriodId),
  });

  if (isLoadingPermissions || course.isLoading || periods.isLoading) {
    return <LoadingState label="Cargando notas…" />;
  }
  if (course.error) return <ErrorState error={course.error} />;
  if (periods.error) return <ErrorState error={periods.error} />;

  if (eligiblePeriods.length === 0) {
    return (
      <EmptyState
        title="Sin períodos configurados"
        description="Todavía no hay períodos de evaluación creados para el año académico de este curso."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-xl font-semibold text-brand-900">Notas</h1>
        <label className="flex items-center gap-2 text-sm text-brand-700">
          Período
          <select
            value={activePeriodId}
            onChange={(e) => setPeriodId(e.target.value)}
            className="focus-ring rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
          >
            {eligiblePeriods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {rubric.isLoading && <LoadingState label="Cargando rúbrica…" />}
      {rubric.error && <ErrorState error={rubric.error} />}

      {!rubric.isLoading && !rubric.error && !rubric.data && (
        <EmptyState
          title="Sin rúbrica para este período"
          description={
            canRecord
              ? 'Coordinación o administración todavía no han creado la rúbrica de este período para esta materia. Créala en Administración > Academia, dentro del grado correspondiente (pestaña "Grados").'
              : "Todavía no hay notas publicadas para este período."
          }
        />
      )}

      {rubric.data && (
        <>
          {(criteria.isLoading || grades.isLoading) && <LoadingState label="Cargando notas…" />}
          {criteria.error && <ErrorState error={criteria.error} />}
          {grades.error && <ErrorState error={grades.error} />}
          {criteria.data &&
            grades.data &&
            (canRecord ? (
              <GradeCaptureGrid
                courseId={courseId}
                periodId={activePeriodId}
                periodLabel={activePeriod?.name ?? ""}
                criteria={criteria.data}
                grades={grades.data}
                canPublish={canPublish}
              />
            ) : (
              <GradeConsultaView
                criteria={criteria.data}
                grades={grades.data}
                isGuardian={isGuardian}
              />
            ))}
        </>
      )}
    </div>
  );
}

function gradeKey(studentId: string, criterionId: string): string {
  return `${studentId}:${criterionId}`;
}

function GradeCaptureGrid({
  courseId,
  periodId,
  periodLabel,
  criteria,
  grades,
  canPublish,
}: {
  courseId: string;
  periodId: string;
  periodLabel: string;
  criteria: RubricCriterion[];
  grades: CriterionGrade[];
  canPublish: boolean;
}) {
  const queryClient = useQueryClient();
  const students = useQuery<CourseStudent[]>({
    queryKey: ["courses", courseId, "students"],
    queryFn: async () => (await apiClient.get(`/courses/${courseId}/students`)).data,
  });

  const activeCriteria = useMemo(
    () => criteria.filter((c) => c.status === "active"),
    [criteria],
  );
  const totalMax = activeCriteria.reduce((sum, c) => sum + Number(c.max_points), 0);

  const gradesByKey = useMemo(() => {
    const map = new Map<string, CriterionGrade>();
    grades.forEach((g) => map.set(gradeKey(g.student_id, g.rubric_criterion_id), g));
    return map;
  }, [grades]);

  const unpublishedCount = grades.filter((g) => g.status !== "published").length;

  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});
  const [confirmingPublish, setConfirmingPublish] = useState(false);

  const invalidateGrades = () =>
    queryClient.invalidateQueries({
      queryKey: ["courses", courseId, "grading-periods", periodId, "grades"],
    });

  const saveMutation = useMutation({
    mutationFn: async (vars: { studentId: string; criterionId: string; score: string }) =>
      (
        await apiClient.put(
          `/courses/${courseId}/students/${vars.studentId}/criterion-grades/${vars.criterionId}`,
          { score: vars.score },
        )
      ).data,
    onSuccess: invalidateGrades,
  });

  const publishMutation = useMutation({
    mutationFn: async () =>
      (await apiClient.post(`/courses/${courseId}/grading-periods/${periodId}/publish`)).data,
    onSuccess: () => {
      invalidateGrades();
      setConfirmingPublish(false);
    },
  });

  function clearCellError(key: string) {
    setCellErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleCellCommit(studentId: string, criterion: RubricCriterion, raw: string) {
    const key = gradeKey(studentId, criterion.id);
    const trimmed = raw.trim();
    if (trimmed === "") {
      clearCellError(key);
      return;
    }
    const nota = Number(trimmed);
    if (Number.isNaN(nota) || nota < 0 || nota > 10) {
      setCellErrors((prev) => ({ ...prev, [key]: "Debe estar entre 0 y 10." }));
      return;
    }
    clearCellError(key);
    const max = Number(criterion.max_points);
    const existing = gradesByKey.get(key);
    if (existing && pointsToNota(Number(existing.score), max) === round2(nota)) return;
    const points = notaToPoints(nota, max);
    saveMutation.mutate({ studentId, criterionId: criterion.id, score: points.toFixed(2) });
  }

  if (students.isLoading) return <LoadingState label="Cargando alumnos…" />;
  if (students.error) return <ErrorState error={students.error} />;
  if (!students.data || students.data.length === 0) {
    return (
      <EmptyState
        title="Sin estudiantes matriculados"
        description="Matricula alumnos en este curso antes de registrar notas."
      />
    );
  }
  if (activeCriteria.length === 0) {
    return (
      <EmptyState
        title="La rúbrica no tiene criterios activos"
        description='Agrega al menos un criterio en Administración > Academia, dentro del grado correspondiente (pestaña "Grados").'
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-100 bg-white p-3">
        <p className="text-sm text-brand-700">
          {grades.length === 0
            ? "Todavía no se ha registrado ninguna nota."
            : unpublishedCount === 0
              ? "Todas las notas de este período ya están publicadas."
              : `${unpublishedCount} nota${unpublishedCount === 1 ? "" : "s"} sin publicar.`}
        </p>
        {canPublish &&
          (confirmingPublish ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-brand-900">
                ¿Publicar {unpublishedCount} nota{unpublishedCount === 1 ? "" : "s"} de "
                {periodLabel}"? Los alumnos y tutores las verán de inmediato.
              </p>
              <button
                type="button"
                onClick={() => publishMutation.mutate()}
                disabled={publishMutation.isPending}
                className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
              >
                Sí, publicar
              </button>
              <button
                type="button"
                onClick={() => setConfirmingPublish(false)}
                className="focus-ring rounded-md border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-100"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingPublish(true)}
              disabled={unpublishedCount === 0}
              className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
            >
              Publicar notas del período
            </button>
          ))}
      </div>
      {publishMutation.isError && <ErrorState error={publishMutation.error} />}

      <div className="overflow-x-auto rounded-xl border border-brand-100 bg-white">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100 bg-brand-50/40">
              <th className="sticky left-0 z-10 bg-brand-50/40 px-3 py-2 text-left text-xs font-medium text-brand-700">
                Alumno
              </th>
              {activeCriteria.map((criterion) => (
                <th
                  key={criterion.id}
                  className="px-3 py-2 text-left text-xs font-medium text-brand-700"
                >
                  {criterion.name}
                  <span className="block font-normal text-slate-400">
                    nota de 0 a 10 · vale {criterion.max_points} pts
                  </span>
                </th>
              ))}
              <th className="px-3 py-2 text-left text-xs font-medium text-brand-700">Total</th>
            </tr>
          </thead>
          <tbody>
            {students.data.map((student) => {
              const name = student.display_name ?? "Sin nombre registrado";
              const studentTotal = activeCriteria.reduce(
                (sum, c) => sum + Number(gradesByKey.get(gradeKey(student.id, c.id))?.score ?? 0),
                0,
              );
              const isComplete = activeCriteria.every((c) =>
                gradesByKey.has(gradeKey(student.id, c.id)),
              );
              return (
                <tr key={student.id} className="border-b border-slate-100">
                  <td className="sticky left-0 z-10 bg-white px-3 py-2">
                    <div className="flex items-center gap-2">
                      <StudentAvatar photoFileId={null} name={name} size="h-7 w-7" />
                      <span className="truncate text-sm font-medium text-brand-900" title={name}>
                        {name}
                      </span>
                    </div>
                  </td>
                  {activeCriteria.map((criterion) => {
                    const key = gradeKey(student.id, criterion.id);
                    const existing = gradesByKey.get(key);
                    const error = cellErrors[key];
                    const isSaving =
                      saveMutation.isPending &&
                      saveMutation.variables?.studentId === student.id &&
                      saveMutation.variables?.criterionId === criterion.id;
                    const ringClass = error
                      ? "ring-red-300 focus:ring-red-400"
                      : existing?.status === "published"
                        ? "ring-emerald-200"
                        : existing
                          ? "ring-amber-200"
                          : "ring-slate-200";
                    const existingNota = existing
                      ? pointsToNota(Number(existing.score), Number(criterion.max_points))
                      : null;
                    const stateLabel = error
                      ? error
                      : existing?.status === "published"
                        ? "Publicada — cualquier cambio se verá de inmediato"
                        : existing
                          ? "En borrador"
                          : "Sin nota";
                    return (
                      <td key={criterion.id} className="px-3 py-2">
                        <input
                          key={`${key}:${existing?.score ?? ""}`}
                          type="number"
                          step="0.01"
                          min={0}
                          max={10}
                          defaultValue={existingNota ?? ""}
                          disabled={isSaving}
                          title={`Nota de 0 a 10 — ${stateLabel}`}
                          aria-label={`${criterion.name} de ${name}, nota de 0 a 10, ${stateLabel}`}
                          onBlur={(e) => handleCellCommit(student.id, criterion, e.target.value)}
                          className={`focus-ring w-20 rounded-md border-0 px-2 py-1 text-sm ring-1 ring-inset disabled:opacity-60 ${ringClass}`}
                        />
                        {error && <p className="mt-0.5 text-xs text-red-600">{error}</p>}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-sm text-slate-700">
                    {studentTotal} / {totalMax}
                    {!isComplete && <span className="ml-1 text-xs text-slate-400">(incompleto)</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {saveMutation.isError && <ErrorState error={saveMutation.error} />}
    </div>
  );
}

export function GradeConsultaView({
  criteria,
  grades,
  isGuardian,
}: {
  criteria: RubricCriterion[];
  grades: CriterionGrade[];
  isGuardian: boolean;
}) {
  const criterionName = (id: string) => criteria.find((c) => c.id === id)?.name ?? "Criterio";
  const criterionMax = (id: string) => criteria.find((c) => c.id === id)?.max_points ?? "0";
  const activeCriteriaCount = criteria.filter((c) => c.status === "active").length;

  if (grades.length === 0) {
    return (
      <EmptyState
        title="Sin notas publicadas todavía"
        description="Cuando el docente publique las notas de este período, aparecerán aquí."
      />
    );
  }

  const byStudent = new Map<string, CriterionGrade[]>();
  grades.forEach((g) => {
    const list = byStudent.get(g.student_id) ?? [];
    list.push(g);
    byStudent.set(g.student_id, list);
  });

  return (
    <div className="space-y-4">
      {[...byStudent.entries()].map(([studentId, rows]) => {
        const total = rows.reduce((sum, r) => sum + Number(r.score), 0);
        const maxTotal = rows.reduce(
          (sum, r) => sum + Number(criterionMax(r.rubric_criterion_id)),
          0,
        );
        const isPartial = rows.length < activeCriteriaCount;
        return (
          <div key={studentId} className="rounded-xl border border-brand-100 bg-white p-4">
            {isGuardian && <StudentGradeHeading studentId={studentId} />}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-brand-100">
                    <th className="px-2 py-1.5 text-left text-xs font-medium text-brand-700">
                      Criterio
                    </th>
                    <th className="px-2 py-1.5 text-left text-xs font-medium text-brand-700">
                      Nota
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const max = Number(criterionMax(row.rubric_criterion_id));
                    const nota = pointsToNota(Number(row.score), max);
                    return (
                      <tr key={row.id} className="border-b border-slate-100">
                        <td className="px-2 py-1.5 text-sm text-slate-700">
                          {criterionName(row.rubric_criterion_id)}
                        </td>
                        <td className="px-2 py-1.5 text-sm text-slate-700">
                          {nota} / 10
                          <span className="ml-1 text-xs text-slate-400">
                            ({row.score} / {max} pts)
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-sm font-medium text-brand-900">
              {isPartial ? "Total parcial" : "Total"}: {total} / {maxTotal}
              {isPartial && (
                <span className="ml-1 text-xs font-normal text-slate-500">
                  (algunas notas de este período todavía no se publican)
                </span>
              )}
            </p>
          </div>
        );
      })}
    </div>
  );
}

function StudentGradeHeading({ studentId }: { studentId: string }) {
  const linked = useQuery<LinkedStudent[]>({
    queryKey: ["me", "students"],
    queryFn: async () => (await apiClient.get("/me/students")).data,
  });
  const name = linked.data?.find((s) => s.student_id === studentId)?.display_name ?? "Alumno";
  return <p className="mb-2 text-sm font-semibold text-brand-900">{name}</p>;
}
