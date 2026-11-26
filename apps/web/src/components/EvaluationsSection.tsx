import { DatePicker } from "./DatePicker";
import { type FormEvent, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { apiClient } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import type {
  Course,
  CourseStudent,
  Evaluation,
  EvaluationAnswer,
  EvaluationAttempt,
  EvaluationAttemptDetail,
  EvaluationGrade,
  EvaluationQuestion,
  EvaluationQuestionKind,
  GradingPeriod,
  Permissions,
  Rubric,
  RubricCriterion,
} from "../lib/types";
import { EmptyState, ErrorState, LoadingState } from "./States";
import { StatusBadge } from "./StatusBadge";
import { StudentAvatar } from "./StudentAvatar";
import { formatDateOnly } from "../lib/dates";

const inputClass = "focus-ring w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm";
const smallBtn =
  "focus-ring rounded-md border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-100";

const QUESTION_KIND_LABELS: Record<EvaluationQuestionKind, string> = {
  single_choice: "Opción única",
  multiple_choice: "Opción múltiple",
  true_false: "Verdadero / falso",
  short_answer: "Respuesta abierta",
};

// Evaluaciones de un curso (pestaña nueva): exámenes y otras actividades que
// pueden o no contar para nota ("evaluada"/"no evaluada"). Si una evaluación
// evaluada se liga a un criterio de la rúbrica del curso, su nota se replica
// ahí automáticamente al registrarla (ver app/modules/evaluations/service.py);
// el criterio ligado conserva su propio estado borrador/publicado, controlado
// solo desde la pestaña Notas.
const evaluationSchema = z.object({
  title: z.string().min(1, "El título es obligatorio."),
  description: z.string().optional(),
  event_date: z.string().optional(),
  is_graded: z.boolean().optional(),
  grading_period_id: z.string().optional(),
  rubric_criterion_id: z.string().optional(),
});
type EvaluationForm = z.infer<typeof evaluationSchema>;

export function EvaluationsSection({
  courseId,
  isStaff,
}: {
  courseId: string;
  isStaff: boolean;
}) {
  const queryClient = useQueryClient();
  const { me, activeSchoolId } = useAuth();
  const roles = me?.memberships.find((m) => m.school_id === activeSchoolId)?.roles ?? [];
  const isGuardian = roles.includes("guardian");

  const { data: permissions } = useQuery<Permissions>({
    queryKey: ["me", "permissions"],
    queryFn: async () => (await apiClient.get("/me/permissions")).data,
  });
  const canManage = permissions?.permissions.includes("assignment:manage") ?? false;
  const canRecord = permissions?.permissions.includes("grade:record") ?? false;
  const canPublishGrades = permissions?.permissions.includes("grade:publish") ?? false;

  const course = useQuery<Course>({
    queryKey: ["courses", courseId],
    queryFn: async () => (await apiClient.get(`/courses/${courseId}`)).data,
  });

  const queryKey = ["courses", courseId, "evaluations"];
  const { data, isLoading, error } = useQuery<Evaluation[]>({
    queryKey,
    queryFn: async () => (await apiClient.get(`/courses/${courseId}/evaluations`)).data,
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey });

  const periods = useQuery<GradingPeriod[]>({
    queryKey: ["grading-periods"],
    queryFn: async () => (await apiClient.get("/grading-periods")).data,
  });
  const eligiblePeriods = useMemo(
    () => periods.data?.filter((p) => p.academic_year_id === course.data?.academic_year_id) ?? [],
    [periods.data, course.data?.academic_year_id],
  );

  const [showForm, setShowForm] = useState(false);
  const {
    register,
    control,
    handleSubmit,
    watch,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<EvaluationForm>({
    resolver: zodResolver(evaluationSchema),
    defaultValues: { is_graded: true },
  });
  const formIsGraded = watch("is_graded");
  const formPeriodId = watch("grading_period_id");

  const criteriaForLink = useCriteriaForPeriod(courseId, formPeriodId);
  const alreadyLinkedCriterionIds = useMemo(
    () => new Set((data ?? []).map((e) => e.rubric_criterion_id).filter(Boolean)),
    [data],
  );

  const createMutation = useMutation({
    mutationFn: async (values: EvaluationForm) =>
      (
        await apiClient.post(`/courses/${courseId}/evaluations`, {
          title: values.title,
          description: values.description || null,
          event_date: values.event_date || null,
          is_graded: values.is_graded ?? true,
          grading_period_id: values.grading_period_id || null,
          rubric_criterion_id: values.rubric_criterion_id || null,
        })
      ).data,
    onSuccess: () => {
      invalidate();
      reset({ is_graded: true });
      setShowForm(false);
    },
  });

  if (isLoading || course.isLoading) return <LoadingState label="Cargando evaluaciones…" />;
  if (error) return <ErrorState error={error} />;
  if (course.error) return <ErrorState error={course.error} />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-xl font-semibold text-brand-900">Evaluaciones</h1>
        {canManage && (
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            {showForm ? "Cancelar" : "+ Nueva evaluación"}
          </button>
        )}
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit((values) => createMutation.mutate(values))}
          className="space-y-3 rounded-xl border border-brand-100 bg-white p-4"
          noValidate
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Título</label>
              <input
                className={inputClass}
                placeholder="Ej. Examen parcial"
                {...register("title")}
              />
              {errors.title && <p className="text-xs text-red-600">{errors.title.message}</p>}
            </div>
            <div>
              <label htmlFor="evaluation-date" className="mb-1 block text-xs font-medium text-slate-600">
                Fecha (opcional)
              </label>
              <Controller
                control={control}
                name="event_date"
                render={({ field }) => (
                  <DatePicker id="evaluation-date" value={field.value ?? ""} onChange={field.onChange}
                    onBlur={field.onBlur} className={inputClass} />
                )}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Descripción (opcional)
              </label>
              <textarea className={inputClass} rows={2} {...register("description")} />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input id="is_graded" type="checkbox" {...register("is_graded")} />
            <label htmlFor="is_graded" className="text-sm text-slate-600">
              Evaluada (cuenta para nota)
            </label>
          </div>

          {formIsGraded && (
            <div className="grid gap-3 rounded-md bg-slate-50 p-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Período (para ligar a un criterio de la rúbrica)
                </label>
                <select className={inputClass} {...register("grading_period_id")}>
                  <option value="">Sin período / sin vínculo</option>
                  {eligiblePeriods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Ligar a criterio de rúbrica (opcional)
                </label>
                <select
                  className={inputClass}
                  disabled={!formPeriodId}
                  {...register("rubric_criterion_id")}
                >
                  <option value="">Ninguno (nota independiente)</option>
                  {criteriaForLink.data
                    ?.filter(
                      (c) => c.status === "active" && !alreadyLinkedCriterionIds.has(c.id),
                    )
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
                <p className="mt-1 text-xs text-slate-500">
                  Al registrar la nota de esta evaluación, se replicará en ese criterio.
                </p>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Crear evaluación
          </button>
          {createMutation.isError && <ErrorState error={createMutation.error} />}
        </form>
      )}

      {data && data.length === 0 && (
        <EmptyState
          title="Sin evaluaciones todavía"
          description={
            canManage
              ? "Crea la primera arriba: un examen, quiz u otra actividad del curso."
              : "El docente todavía no ha publicado evaluaciones para este curso."
          }
        />
      )}

      {data && data.length > 0 && (
        <div className="space-y-3">
          {data.map((evaluation) => (
            <EvaluationCard
              key={evaluation.id}
              evaluation={evaluation}
              courseId={courseId}
              isStaff={isStaff}
              isGuardian={isGuardian}
              canManage={canManage}
              canRecord={canRecord}
              canPublishGrades={canPublishGrades}
              onChanged={invalidate}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function useCriteriaForPeriod(courseId: string, periodId: string | undefined) {
  const rubric = useQuery<Rubric | null>({
    queryKey: ["courses", courseId, "grading-periods", periodId, "rubric"],
    queryFn: async () =>
      (await apiClient.get(`/courses/${courseId}/grading-periods/${periodId}/rubric`)).data,
    enabled: Boolean(periodId),
  });
  return useQuery<RubricCriterion[]>({
    queryKey: ["rubric-criteria", rubric.data?.id],
    queryFn: async () => (await apiClient.get(`/rubrics/${rubric.data!.id}/criteria`)).data,
    enabled: Boolean(rubric.data),
  });
}

// --- Banco de preguntas (estilo examen) ---
//
// Si una evaluación tiene preguntas propias, deja de ser una simple ficha de
// nota manual: el alumno la presenta en línea (ver StudentExamPanel/ExamRunner
// más abajo) y se autocalifica (opción única/múltiple/verdadero-falso) o queda
// pendiente de revisión manual (respuesta abierta, ver AttemptsReviewPanel).
// Las preguntas solo se arman mientras la evaluación está en borrador — una
// vez publicada quedan congeladas (ver app/modules/evaluations/service.py).
function QuestionsPanel({ evaluation }: { evaluation: Evaluation }) {
  const queryClient = useQueryClient();
  const queryKey = ["evaluations", evaluation.id, "questions"];
  const { data, isLoading, error } = useQuery<EvaluationQuestion[]>({
    queryKey,
    queryFn: async () => (await apiClient.get(`/evaluations/${evaluation.id}/questions`)).data,
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey });
  const [showForm, setShowForm] = useState(false);
  const editable = evaluation.status === "draft";

  const archiveMutation = useMutation({
    mutationFn: async (questionId: string) =>
      (await apiClient.post(`/evaluations/questions/${questionId}/archive`)).data,
    onSuccess: invalidate,
  });

  if (isLoading) return <LoadingState label="Cargando preguntas…" />;
  if (error) return <ErrorState error={error} />;

  const totalPoints = (data ?? []).reduce((sum, q) => sum + Number(q.points), 0);

  return (
    <div className="space-y-3">
      {(!data || data.length === 0) && (
        <p className="text-sm text-slate-500">
          {editable
            ? "Todavía no hay preguntas. Agrega la primera abajo para convertir esta evaluación en un examen en línea."
            : "Esta evaluación no tiene preguntas configuradas."}
        </p>
      )}
      {data && data.length > 0 && (
        <>
          <p
            className={`text-xs font-medium ${
              totalPoints === 100 ? "text-emerald-700" : "text-amber-700"
            }`}
          >
            Total: {totalPoints} / 100 puntos
            {editable && totalPoints !== 100 && " — debe sumar 100 para poder publicar."}
          </p>
          <ol className="space-y-2">
          {data.map((question, idx) => (
            <li key={question.id} className="rounded-md border border-slate-200 p-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-brand-900">
                    {idx + 1}. {question.prompt}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {QUESTION_KIND_LABELS[question.kind]} · {question.points} pts
                  </p>
                </div>
                {editable && (
                  <button
                    type="button"
                    onClick={() => archiveMutation.mutate(question.id)}
                    disabled={archiveMutation.isPending}
                    className="focus-ring shrink-0 rounded-md border border-red-200 px-2 py-0.5 text-xs text-red-700 hover:bg-red-50"
                  >
                    Quitar
                  </button>
                )}
              </div>
              {question.options.length > 0 && (
                <ul className="mt-1.5 space-y-0.5 pl-4 text-xs text-slate-600">
                  {question.options.map((opt) => (
                    <li
                      key={opt.id}
                      className={opt.is_correct ? "font-medium text-emerald-700" : ""}
                    >
                      {opt.is_correct ? "✓ " : "— "}
                      {opt.label}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
          </ol>
        </>
      )}
      {archiveMutation.isError && <ErrorState error={archiveMutation.error} />}

      {editable &&
        (showForm ? (
          <QuestionForm
            evaluationId={evaluation.id}
            onCreated={() => {
              invalidate();
              setShowForm(false);
            }}
            onCancel={() => setShowForm(false)}
          />
        ) : (
          <button type="button" onClick={() => setShowForm(true)} className={smallBtn}>
            + Agregar pregunta
          </button>
        ))}
      {!editable && (
        <p className="text-xs text-slate-500">
          Las preguntas quedan congeladas una vez publicada la evaluación.
        </p>
      )}
    </div>
  );
}

function QuestionForm({
  evaluationId,
  onCreated,
  onCancel,
}: {
  evaluationId: string;
  onCreated: () => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<EvaluationQuestionKind>("single_choice");
  const [prompt, setPrompt] = useState("");
  const [points, setPoints] = useState("1");
  const [options, setOptions] = useState<{ label: string; is_correct: boolean }[]>([
    { label: "", is_correct: false },
    { label: "", is_correct: false },
  ]);
  const [correctBoolean, setCorrectBoolean] = useState<"true" | "false">("true");
  const [formError, setFormError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = { kind, prompt: prompt.trim(), points };
      if (kind === "single_choice" || kind === "multiple_choice") {
        body.options = options
          .filter((o) => o.label.trim() !== "")
          .map((o) => ({ label: o.label.trim(), is_correct: o.is_correct }));
      } else if (kind === "true_false") {
        body.correct_boolean = correctBoolean === "true";
      }
      return (await apiClient.post(`/evaluations/${evaluationId}/questions`, body)).data;
    },
    onSuccess: onCreated,
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!prompt.trim()) {
      setFormError("El enunciado es obligatorio.");
      return;
    }
    setFormError(null);
    createMutation.mutate();
  }

  function updateOption(idx: number, patch: Partial<{ label: string; is_correct: boolean }>) {
    setOptions((prev) => prev.map((o, i) => (i === idx ? { ...o, ...patch } : o)));
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 rounded-md bg-slate-50 p-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-medium text-slate-600">
            Tipo de pregunta
          </label>
          <select
            className={inputClass}
            value={kind}
            onChange={(e) => setKind(e.target.value as EvaluationQuestionKind)}
          >
            {Object.entries(QUESTION_KIND_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-600">Puntaje</label>
          <input
            type="number"
            min="0.01"
            step="0.01"
            className={inputClass}
            value={points}
            onChange={(e) => setPoints(e.target.value)}
          />
        </div>
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-600">Enunciado</label>
        <textarea
          className={inputClass}
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
      </div>

      {(kind === "single_choice" || kind === "multiple_choice") && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-600">
            Opciones (
            {kind === "single_choice" ? "marca la correcta" : "marca una o más correctas"})
          </p>
          {options.map((opt, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <input
                type={kind === "single_choice" ? "radio" : "checkbox"}
                name="correct-option"
                checked={opt.is_correct}
                onChange={() =>
                  kind === "single_choice"
                    ? setOptions((prev) => prev.map((o, i) => ({ ...o, is_correct: i === idx })))
                    : updateOption(idx, { is_correct: !opt.is_correct })
                }
              />
              <input
                className={inputClass}
                placeholder={`Opción ${idx + 1}`}
                value={opt.label}
                onChange={(e) => updateOption(idx, { label: e.target.value })}
              />
              {options.length > 2 && (
                <button
                  type="button"
                  className="shrink-0 text-xs text-red-600 hover:underline"
                  onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                >
                  Quitar
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className={smallBtn}
            onClick={() => setOptions((prev) => [...prev, { label: "", is_correct: false }])}
          >
            + Opción
          </button>
        </div>
      )}

      {kind === "true_false" && (
        <div className="flex items-center gap-4 text-sm">
          <label className="flex items-center gap-1.5">
            <input
              type="radio"
              name="true-false"
              checked={correctBoolean === "true"}
              onChange={() => setCorrectBoolean("true")}
            />
            Verdadero
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="radio"
              name="true-false"
              checked={correctBoolean === "false"}
              onChange={() => setCorrectBoolean("false")}
            />
            Falso
          </label>
        </div>
      )}

      {kind === "short_answer" && (
        <p className="text-xs text-slate-500">
          El alumno responderá en texto libre; el docente le asignará el puntaje manualmente al
          revisar el intento.
        </p>
      )}

      {formError && <p className="text-xs text-red-600">{formError}</p>}
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={createMutation.isPending}
          className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
        >
          Agregar pregunta
        </button>
        <button type="button" className={smallBtn} onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function EvaluationCard({
  evaluation,
  courseId,
  isStaff,
  isGuardian,
  canManage,
  canRecord,
  canPublishGrades,
  onChanged,
}: {
  evaluation: Evaluation;
  courseId: string;
  isStaff: boolean;
  isGuardian: boolean;
  canManage: boolean;
  canRecord: boolean;
  canPublishGrades: boolean;
  onChanged: () => void;
}) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [showQuestions, setShowQuestions] = useState(false);
  const [showGrades, setShowGrades] = useState(false);

  const publishMutation = useMutation({
    mutationFn: async () => (await apiClient.post(`/evaluations/${evaluation.id}/publish`)).data,
    onSuccess: onChanged,
  });

  const deleteMutation = useMutation({
    mutationFn: async () => (await apiClient.delete(`/evaluations/${evaluation.id}`)).data,
    onSuccess: () => {
      setConfirmingDelete(false);
      onChanged();
    },
  });

  return (
    <div className="rounded-xl border border-brand-100 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-medium text-brand-900">{evaluation.title}</p>
          {evaluation.description && (
            <p className="mt-0.5 text-sm text-slate-600">{evaluation.description}</p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
            {evaluation.event_date && <span>{formatDateOnly(evaluation.event_date)}</span>}
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 ring-1 ring-inset ${
                evaluation.is_graded
                  ? "bg-brand-50 text-brand-700 ring-brand-200"
                  : "bg-slate-100 text-slate-600 ring-slate-200"
              }`}
            >
              {evaluation.is_graded ? "Evaluada" : "No evaluada"}
            </span>
            {evaluation.rubric_criterion_id && (
              <span
                className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 ring-1 ring-inset ring-emerald-200"
                title="Al registrar su nota, se replica en el criterio ligado de la rúbrica."
              >
                Ligada a rúbrica
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={evaluation.status} />
          {canManage && evaluation.status === "draft" && (
            <button
              type="button"
              onClick={() => publishMutation.mutate()}
              disabled={publishMutation.isPending}
              className={smallBtn}
            >
              Publicar
            </button>
          )}
          {canManage &&
            (confirmingDelete ? (
              <>
                <span className="text-xs text-slate-600">¿Eliminar?</span>
                <button
                  type="button"
                  onClick={() => deleteMutation.mutate()}
                  disabled={deleteMutation.isPending}
                  className="focus-ring rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                >
                  Sí, eliminar
                </button>
                <button
                  type="button"
                  className={smallBtn}
                  onClick={() => setConfirmingDelete(false)}
                >
                  Cancelar
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="focus-ring rounded-md border border-red-200 px-2.5 py-1 text-xs text-red-700 hover:bg-red-50"
              >
                Eliminar
              </button>
            ))}
        </div>
      </div>
      {publishMutation.isError && <ErrorState error={publishMutation.error} />}
      {deleteMutation.isError && <ErrorState error={deleteMutation.error} />}

      <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
        {isStaff ? (
          <>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowQuestions((v) => !v)}
                className={smallBtn}
              >
                {showQuestions ? "Ocultar preguntas" : "Preguntas"}
              </button>
              <button type="button" onClick={() => setShowGrades((v) => !v)} className={smallBtn}>
                {showGrades
                  ? "Ocultar"
                  : evaluation.is_graded
                    ? "Notas e intentos"
                    : "Intentos"}
              </button>
            </div>
            {showQuestions && <QuestionsPanel evaluation={evaluation} />}
            {showGrades && (
              <div className="space-y-4">
                {evaluation.is_graded && (
                  <EvaluationGradesGrid
                    evaluation={evaluation}
                    courseId={courseId}
                    canRecord={canRecord}
                    canPublishGrades={canPublishGrades}
                  />
                )}
                <AttemptsReviewPanel
                  evaluation={evaluation}
                  courseId={courseId}
                  canRecord={canRecord}
                />
              </div>
            )}
          </>
        ) : (
          <StudentExamPanel evaluation={evaluation} isGuardian={isGuardian} />
        )}
      </div>
    </div>
  );
}

function OwnGradeBadge({
  evaluationId,
  isGuardian,
}: {
  evaluationId: string;
  isGuardian: boolean;
}) {
  const grades = useQuery<EvaluationGrade[]>({
    queryKey: ["evaluations", evaluationId, "grades"],
    queryFn: async () => (await apiClient.get(`/evaluations/${evaluationId}/grades`)).data,
  });
  if (grades.isLoading) return null;
  if (!grades.data || grades.data.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        {isGuardian ? "Nota pendiente de publicar." : "Tu nota está pendiente de publicar."}
      </p>
    );
  }
  return (
    <p className="text-sm font-medium text-brand-900">Nota: {grades.data[0].score} / 10</p>
  );
}

// --- El alumno presenta el examen ---

function StudentExamPanel({
  evaluation,
  isGuardian,
}: {
  evaluation: Evaluation;
  isGuardian: boolean;
}) {
  const questions = useQuery<EvaluationQuestion[]>({
    queryKey: ["evaluations", evaluation.id, "questions"],
    queryFn: async () => (await apiClient.get(`/evaluations/${evaluation.id}/questions`)).data,
    enabled: evaluation.status === "published",
  });

  if (evaluation.status !== "published") return null;
  if (questions.isLoading) return <LoadingState label="Cargando evaluación…" />;
  if (questions.error) return <ErrorState error={questions.error} />;

  const hasQuestions = (questions.data?.length ?? 0) > 0;

  if (!hasQuestions) {
    return evaluation.is_graded ? (
      <OwnGradeBadge evaluationId={evaluation.id} isGuardian={isGuardian} />
    ) : null;
  }

  if (isGuardian) {
    // El tutor no presenta el examen, solo ve la nota una vez publicada.
    return evaluation.is_graded ? (
      <OwnGradeBadge evaluationId={evaluation.id} isGuardian={isGuardian} />
    ) : (
      <p className="text-sm text-slate-500">
        Esta evaluación es un examen en línea que presenta el alumno.
      </p>
    );
  }

  return <ExamRunner evaluation={evaluation} questions={questions.data ?? []} />;
}

function ExamRunner({
  evaluation,
  questions,
}: {
  evaluation: Evaluation;
  questions: EvaluationQuestion[];
}) {
  const queryClient = useQueryClient();
  const attemptQueryKey = ["evaluations", evaluation.id, "attempts", "me"];
  const attempt = useQuery<EvaluationAttemptDetail | null>({
    queryKey: attemptQueryKey,
    queryFn: async () => (await apiClient.get(`/evaluations/${evaluation.id}/attempts/me`)).data,
  });
  const invalidateAttempt = () => queryClient.invalidateQueries({ queryKey: attemptQueryKey });

  const startMutation = useMutation({
    mutationFn: async () =>
      (await apiClient.post(`/evaluations/${evaluation.id}/attempts/me/start`)).data,
    onSuccess: invalidateAttempt,
  });

  if (attempt.isLoading) return <LoadingState label="Cargando tu intento…" />;
  if (attempt.error) return <ErrorState error={attempt.error} />;

  if (!attempt.data) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-slate-600">
          Este examen tiene {questions.length} pregunta{questions.length === 1 ? "" : "s"}. Una
          vez que lo inicies, tus respuestas se guardan automáticamente.
        </p>
        <button
          type="button"
          onClick={() => startMutation.mutate()}
          disabled={startMutation.isPending}
          className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
        >
          Presentar examen
        </button>
        {startMutation.isError && <ErrorState error={startMutation.error} />}
      </div>
    );
  }

  if (attempt.data.attempt.status === "in_progress") {
    return (
      <ExamForm
        evaluation={evaluation}
        questions={questions}
        attemptDetail={attempt.data}
        onChanged={invalidateAttempt}
      />
    );
  }

  return <ExamReview questions={questions} attemptDetail={attempt.data} />;
}

function ExamForm({
  evaluation,
  questions,
  attemptDetail,
  onChanged,
}: {
  evaluation: Evaluation;
  questions: EvaluationQuestion[];
  attemptDetail: EvaluationAttemptDetail;
  onChanged: () => void;
}) {
  const answersByQuestion = useMemo(() => {
    const map = new Map<string, EvaluationAnswer>();
    attemptDetail.answers.forEach((a) => map.set(a.question_id, a));
    return map;
  }, [attemptDetail.answers]);

  const saveMutation = useMutation({
    mutationFn: async (vars: {
      questionId: string;
      body: { option_ids?: string[]; answer_text?: string };
    }) =>
      (
        await apiClient.put(
          `/evaluations/${evaluation.id}/attempts/me/answers/${vars.questionId}`,
          vars.body,
        )
      ).data,
    onSuccess: onChanged,
  });

  const [confirmingSubmit, setConfirmingSubmit] = useState(false);
  const submitMutation = useMutation({
    mutationFn: async () =>
      (await apiClient.post(`/evaluations/${evaluation.id}/attempts/me/submit`)).data,
    onSuccess: () => {
      setConfirmingSubmit(false);
      onChanged();
    },
  });

  function handleChoice(question: EvaluationQuestion, optionId: string, checked: boolean) {
    const current = answersByQuestion.get(question.id)?.option_ids ?? [];
    const next =
      question.kind === "multiple_choice"
        ? checked
          ? [...current, optionId]
          : current.filter((id) => id !== optionId)
        : [optionId];
    saveMutation.mutate({ questionId: question.id, body: { option_ids: next } });
  }

  function handleText(question: EvaluationQuestion, text: string) {
    saveMutation.mutate({ questionId: question.id, body: { answer_text: text } });
  }

  const answeredCount = questions.filter((q) => {
    const a = answersByQuestion.get(q.id);
    if (!a) return false;
    return q.kind === "short_answer" ? Boolean(a.answer_text?.trim()) : a.option_ids.length > 0;
  }).length;

  return (
    <div className="space-y-4">
      <p className="text-sm text-brand-700">
        {answeredCount} de {questions.length} pregunta{questions.length === 1 ? "" : "s"}{" "}
        respondida{answeredCount === 1 ? "" : "s"}. Tus respuestas se guardan automáticamente.
      </p>
      <ol className="space-y-3">
        {questions.map((question, idx) => {
          const answer = answersByQuestion.get(question.id);
          return (
            <li key={question.id} className="rounded-md border border-slate-200 p-3">
              <p className="text-sm font-medium text-brand-900">
                {idx + 1}. {question.prompt}{" "}
                <span className="font-normal text-slate-500">({question.points} pts)</span>
              </p>
              <div className="mt-2 space-y-1.5">
                {question.kind === "short_answer" ? (
                  <textarea
                    className={inputClass}
                    rows={3}
                    defaultValue={answer?.answer_text ?? ""}
                    onBlur={(e) => handleText(question, e.target.value)}
                  />
                ) : (
                  question.options.map((opt) => (
                    <label key={opt.id} className="flex items-center gap-2 text-sm">
                      <input
                        type={question.kind === "multiple_choice" ? "checkbox" : "radio"}
                        name={question.id}
                        checked={(answer?.option_ids ?? []).includes(opt.id)}
                        onChange={(e) => handleChoice(question, opt.id, e.target.checked)}
                      />
                      {opt.label}
                    </label>
                  ))
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {saveMutation.isError && <ErrorState error={saveMutation.error} />}

      {confirmingSubmit ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-amber-50 p-3">
          <p className="text-sm text-amber-900">
            ¿Enviar el examen? No podrás modificar tus respuestas después.
          </p>
          <button
            type="button"
            onClick={() => submitMutation.mutate()}
            disabled={submitMutation.isPending}
            className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Sí, enviar
          </button>
          <button type="button" className={smallBtn} onClick={() => setConfirmingSubmit(false)}>
            Cancelar
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirmingSubmit(true)}
          className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          Enviar examen
        </button>
      )}
      {submitMutation.isError && <ErrorState error={submitMutation.error} />}
    </div>
  );
}

function ExamReview({
  questions,
  attemptDetail,
}: {
  questions: EvaluationQuestion[];
  attemptDetail: EvaluationAttemptDetail;
}) {
  const answersByQuestion = useMemo(() => {
    const map = new Map<string, EvaluationAnswer>();
    attemptDetail.answers.forEach((a) => map.set(a.question_id, a));
    return map;
  }, [attemptDetail.answers]);

  const { attempt } = attemptDetail;
  const pending = questions.some((q) => {
    const a = answersByQuestion.get(q.id);
    return !a || a.points_awarded === null;
  });

  return (
    <div className="space-y-3">
      <div className="rounded-md bg-brand-50 p-3">
        {attempt.score !== null ? (
          <p className="text-sm font-medium text-brand-900">Nota: {attempt.score} / 10</p>
        ) : pending ? (
          <p className="text-sm text-slate-600">
            Examen enviado. Una o más preguntas están pendientes de revisión del docente.
          </p>
        ) : (
          <p className="text-sm text-slate-600">
            Examen enviado y calificado. Tu nota está pendiente de publicar.
          </p>
        )}
      </div>
      <ol className="space-y-2">
        {questions.map((question, idx) => {
          const answer = answersByQuestion.get(question.id);
          const selectedLabels = question.options
            .filter((opt) => (answer?.option_ids ?? []).includes(opt.id))
            .map((opt) => opt.label);
          return (
            <li key={question.id} className="rounded-md border border-slate-200 p-2.5 text-sm">
              <p className="font-medium text-brand-900">
                {idx + 1}. {question.prompt}
              </p>
              <p className="mt-1 text-slate-600">
                Tu respuesta:{" "}
                {question.kind === "short_answer"
                  ? answer?.answer_text || "(sin responder)"
                  : selectedLabels.length > 0
                    ? selectedLabels.join(", ")
                    : "(sin responder)"}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                {answer?.points_awarded !== null && answer?.points_awarded !== undefined
                  ? `${answer.points_awarded} / ${question.points} pts`
                  : "Pendiente de revisión"}
              </p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// --- El docente/admin revisa los intentos ---

function AttemptsReviewPanel({
  evaluation,
  courseId,
  canRecord,
}: {
  evaluation: Evaluation;
  courseId: string;
  canRecord: boolean;
}) {
  const students = useQuery<CourseStudent[]>({
    queryKey: ["courses", courseId, "students"],
    queryFn: async () => (await apiClient.get(`/courses/${courseId}/students`)).data,
  });
  const attempts = useQuery<EvaluationAttempt[]>({
    queryKey: ["evaluations", evaluation.id, "attempts"],
    queryFn: async () => (await apiClient.get(`/evaluations/${evaluation.id}/attempts`)).data,
  });
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(null);

  if (students.isLoading || attempts.isLoading) return <LoadingState label="Cargando intentos…" />;
  if (students.error) return <ErrorState error={students.error} />;
  if (attempts.error) return <ErrorState error={attempts.error} />;

  const attemptsByStudent = new Map((attempts.data ?? []).map((a) => [a.student_id, a]));
  const studentsWithAttempt = (students.data ?? []).filter((s) => attemptsByStudent.has(s.id));

  if (studentsWithAttempt.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        Nadie ha presentado un intento de examen todavía para esta evaluación.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {studentsWithAttempt.map((student) => {
        const attempt = attemptsByStudent.get(student.id)!;
        const name = student.display_name ?? "Sin nombre registrado";
        const expanded = expandedStudentId === student.id;
        return (
          <div key={student.id} className="rounded-md border border-slate-200 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <StudentAvatar photoFileId={null} name={name} size="h-7 w-7" />
                <span className="text-sm font-medium text-brand-900">{name}</span>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500">
                  {attempt.status === "in_progress"
                    ? "En curso"
                    : attempt.status === "submitted"
                      ? "Enviado — pendiente de revisión"
                      : `Calificado: ${attempt.score} / 10`}
                </span>
                <button
                  type="button"
                  className={smallBtn}
                  onClick={() => setExpandedStudentId(expanded ? null : student.id)}
                >
                  {expanded ? "Cerrar" : "Revisar"}
                </button>
              </div>
            </div>
            {expanded && (
              <AttemptDetailPanel
                evaluation={evaluation}
                studentId={student.id}
                canRecord={canRecord}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function AttemptDetailPanel({
  evaluation,
  studentId,
  canRecord,
}: {
  evaluation: Evaluation;
  studentId: string;
  canRecord: boolean;
}) {
  const queryClient = useQueryClient();
  const questions = useQuery<EvaluationQuestion[]>({
    queryKey: ["evaluations", evaluation.id, "questions"],
    queryFn: async () => (await apiClient.get(`/evaluations/${evaluation.id}/questions`)).data,
  });
  const detailQueryKey = ["evaluations", evaluation.id, "attempts", studentId];
  const detail = useQuery<EvaluationAttemptDetail>({
    queryKey: detailQueryKey,
    queryFn: async () =>
      (await apiClient.get(`/evaluations/${evaluation.id}/attempts/${studentId}`)).data,
  });
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: detailQueryKey });
    queryClient.invalidateQueries({ queryKey: ["evaluations", evaluation.id, "attempts"] });
    queryClient.invalidateQueries({ queryKey: ["evaluations", evaluation.id, "grades"] });
  };

  const gradeMutation = useMutation({
    mutationFn: async (vars: { questionId: string; score: string }) =>
      (
        await apiClient.put(
          `/evaluations/${evaluation.id}/attempts/${studentId}/answers/${vars.questionId}/grade`,
          { score: vars.score },
        )
      ).data,
    onSuccess: invalidate,
  });

  if (questions.isLoading || detail.isLoading) {
    return <LoadingState label="Cargando respuestas…" />;
  }
  if (questions.error) return <ErrorState error={questions.error} />;
  if (detail.error) return <ErrorState error={detail.error} />;

  const answersByQuestion = new Map((detail.data?.answers ?? []).map((a) => [a.question_id, a]));

  return (
    <div className="mt-2 space-y-2 border-t border-slate-100 pt-2">
      {(questions.data ?? []).map((question, idx) => {
        const answer = answersByQuestion.get(question.id);
        const selectedLabels = question.options
          .filter((opt) => (answer?.option_ids ?? []).includes(opt.id))
          .map((opt) => opt.label);
        const isPending = question.kind === "short_answer" && answer?.points_awarded === null;
        return (
          <div key={question.id} className="text-sm">
            <p className="font-medium text-brand-900">
              {idx + 1}. {question.prompt}
            </p>
            <p className="text-slate-600">
              Respuesta:{" "}
              {question.kind === "short_answer"
                ? answer?.answer_text || "(sin responder)"
                : selectedLabels.length > 0
                  ? selectedLabels.join(", ")
                  : "(sin responder)"}
            </p>
            {isPending && canRecord ? (
              <ShortAnswerGradeForm
                questionPoints={question.points}
                pending={gradeMutation.isPending}
                onSave={(score) => gradeMutation.mutate({ questionId: question.id, score })}
              />
            ) : (
              <p className="text-xs text-slate-500">
                {answer?.points_awarded !== null && answer?.points_awarded !== undefined
                  ? `${answer.points_awarded} / ${question.points} pts`
                  : "Pendiente de revisión"}
              </p>
            )}
          </div>
        );
      })}
      {gradeMutation.isError && <ErrorState error={gradeMutation.error} />}
    </div>
  );
}

function ShortAnswerGradeForm({
  questionPoints,
  pending,
  onSave,
}: {
  questionPoints: string;
  pending: boolean;
  onSave: (score: string) => void;
}) {
  const [value, setValue] = useState("");
  return (
    <div className="mt-1 flex items-center gap-2">
      <span className="text-xs text-slate-500">
        Nota (0 a 10, sobre los {questionPoints} pts de esta pregunta):
      </span>
      <input
        type="number"
        min="0"
        max="10"
        step="0.01"
        placeholder="0–10"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="focus-ring w-20 rounded-md border border-slate-300 px-2 py-1 text-xs"
      />
      <button
        type="button"
        disabled={pending || value.trim() === ""}
        onClick={() => onSave(value)}
        className="focus-ring rounded-md bg-brand-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
      >
        Guardar nota
      </button>
    </div>
  );
}

function gradeKey(studentId: string): string {
  return studentId;
}

function EvaluationGradesGrid({
  evaluation,
  courseId,
  canRecord,
  canPublishGrades,
}: {
  evaluation: Evaluation;
  courseId: string;
  canRecord: boolean;
  canPublishGrades: boolean;
}) {
  const queryClient = useQueryClient();
  const students = useQuery<CourseStudent[]>({
    queryKey: ["courses", courseId, "students"],
    queryFn: async () => (await apiClient.get(`/courses/${courseId}/students`)).data,
  });
  const gradesQueryKey = ["evaluations", evaluation.id, "grades"];
  const grades = useQuery<EvaluationGrade[]>({
    queryKey: gradesQueryKey,
    queryFn: async () => (await apiClient.get(`/evaluations/${evaluation.id}/grades`)).data,
  });

  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});
  const [confirmingPublish, setConfirmingPublish] = useState(false);

  const invalidateGrades = () => queryClient.invalidateQueries({ queryKey: gradesQueryKey });

  const saveMutation = useMutation({
    mutationFn: async (vars: { studentId: string; score: string }) =>
      (
        await apiClient.put(`/evaluations/${evaluation.id}/students/${vars.studentId}/grade`, {
          score: vars.score,
        })
      ).data,
    onSuccess: invalidateGrades,
  });

  const publishMutation = useMutation({
    mutationFn: async () => (await apiClient.post(`/evaluations/${evaluation.id}/grades/publish`)).data,
    onSuccess: () => {
      invalidateGrades();
      setConfirmingPublish(false);
    },
  });

  const gradesByStudent = useMemo(() => {
    const map = new Map<string, EvaluationGrade>();
    (grades.data ?? []).forEach((g) => map.set(gradeKey(g.student_id), g));
    return map;
  }, [grades.data]);

  const unpublishedCount = (grades.data ?? []).filter((g) => g.status !== "published").length;

  function handleCommit(studentId: string, raw: string) {
    const key = gradeKey(studentId);
    const trimmed = raw.trim();
    if (trimmed === "") return;
    const nota = Number(trimmed);
    if (Number.isNaN(nota) || nota < 0 || nota > 10) {
      setCellErrors((prev) => ({ ...prev, [key]: "Debe estar entre 0 y 10." }));
      return;
    }
    setCellErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    const existing = gradesByStudent.get(key);
    if (existing && Number(existing.score) === nota) return;
    saveMutation.mutate({ studentId, score: nota.toFixed(2) });
  }

  if (students.isLoading || grades.isLoading) return <LoadingState label="Cargando alumnos…" />;
  if (students.error) return <ErrorState error={students.error} />;
  if (grades.error) return <ErrorState error={grades.error} />;
  if (!students.data || students.data.length === 0) {
    return (
      <EmptyState
        title="Sin alumnos matriculados"
        description="Matricula alumnos en este curso antes de registrar notas."
      />
    );
  }

  return (
    <div className="mt-3 space-y-2">
      {evaluation.rubric_criterion_id && (
        <p className="text-xs text-brand-700">
          Esta evaluación está ligada a la rúbrica: al guardar una nota, también se actualiza el
          criterio correspondiente (sigue publicándose desde la pestaña "Notas").
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-brand-700">
          {(grades.data?.length ?? 0) === 0
            ? "Todavía no se ha registrado ninguna nota."
            : unpublishedCount === 0
              ? "Todas las notas ya están publicadas."
              : `${unpublishedCount} nota${unpublishedCount === 1 ? "" : "s"} sin publicar.`}
        </p>
        {canPublishGrades &&
          (confirmingPublish ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-brand-900">
                ¿Publicar {unpublishedCount} nota{unpublishedCount === 1 ? "" : "s"} de "
                {evaluation.title}"?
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
                className={smallBtn}
              >
                Cancelar
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingPublish(true)}
              disabled={unpublishedCount === 0}
              className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
            >
              Publicar notas
            </button>
          ))}
      </div>
      {publishMutation.isError && <ErrorState error={publishMutation.error} />}

      <div className="overflow-x-auto rounded-lg border border-brand-50">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100 bg-brand-50/40">
              <th className="px-3 py-2 text-left text-xs font-medium text-brand-700">Alumno</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-brand-700">
                Nota de 0 a 10
              </th>
            </tr>
          </thead>
          <tbody>
            {students.data.map((student) => {
              const name = student.display_name ?? "Sin nombre registrado";
              const key = gradeKey(student.id);
              const existing = gradesByStudent.get(key);
              const error = cellErrors[key];
              const isSaving = saveMutation.isPending && saveMutation.variables?.studentId === student.id;
              const ringClass = error
                ? "ring-red-300 focus:ring-red-400"
                : existing?.status === "published"
                  ? "ring-emerald-200"
                  : existing
                    ? "ring-amber-200"
                    : "ring-slate-200";
              const stateLabel = error
                ? error
                : existing?.status === "published"
                  ? "Publicada — cualquier cambio se verá de inmediato"
                  : existing
                    ? "En borrador"
                    : "Sin nota";
              return (
                <tr key={student.id} className="border-b border-slate-100">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <StudentAvatar photoFileId={null} name={name} size="h-7 w-7" />
                      <span className="truncate text-sm font-medium text-brand-900" title={name}>
                        {name}
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <input
                      key={`${key}:${existing?.score ?? ""}`}
                      type="number"
                      step="0.01"
                      min={0}
                      max={10}
                      defaultValue={existing?.score ?? ""}
                      disabled={!canRecord || isSaving}
                      title={`Nota de 0 a 10 — ${stateLabel}`}
                      aria-label={`Nota de ${name}, de 0 a 10, ${stateLabel}`}
                      onBlur={(e) => handleCommit(student.id, e.target.value)}
                      className={`focus-ring w-20 rounded-md border-0 px-2 py-1 text-sm ring-1 ring-inset disabled:opacity-60 ${ringClass}`}
                    />
                    {error && <p className="mt-0.5 text-xs text-red-600">{error}</p>}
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
