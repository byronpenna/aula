import { useState, type ReactNode } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import type { AcademicYear, GradeLevel, Section } from "../lib/types";
import { DatePicker } from "./DatePicker";
import { ErrorState, LoadingState } from "./States";

interface Selection {
  yearId: string;
  sectionId: string;
}

interface BatchInput {
  target_section_id: string;
  source_section_id?: string;
  starts_on: string;
  include_courses: boolean;
  csv_text?: string;
}

interface BatchPreview {
  rows: { line: number; student_number: string; name: string; action: keyof typeof actions; message: string | null }[];
  course_count: number;
  preview_token: string;
  applied: number;
}

interface ClosurePreview {
  year_label: string;
  status: string;
  students: number;
  courses: number;
}

const actions = {
  create: "Crear alumno y matricular",
  enroll: "Matricular",
  transfer: "Trasladar",
  existing: "Ya matriculado",
  error: "Revisar",
};
const blankSelection = { yearId: "", sectionId: "" };
const inputClass = "focus-ring w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm";
const primaryClass = "focus-ring rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60";
const secondaryClass = "focus-ring rounded-md border border-brand-200 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-medium text-slate-600">{label}</span>
      {children}
    </label>
  );
}

export function BulkEnrollmentSection({ canEnroll, yearId }: { canEnroll: boolean; yearId: string }) {
  const { activeSchoolId, me } = useAuth();
  if (!activeSchoolId || !me) return null;
  return <SchoolEnrollmentPanel key={activeSchoolId + me.id} schoolId={activeSchoolId} userId={me.id} canEnroll={canEnroll} yearId={yearId} />;
}

function SchoolEnrollmentPanel({ schoolId, userId, canEnroll, yearId }: {
  schoolId: string; userId: string; canEnroll: boolean; yearId: string;
}) {
  const params = { school_id: schoolId };
  const [years, sections, grades] = useQueries({
    queries: [
      {
        queryKey: ["academic-years", schoolId, userId],
        queryFn: async ({ signal }) => (await apiClient.get<AcademicYear[]>("/academic-years", { params, signal })).data,
      },
      {
        queryKey: ["sections", schoolId, userId],
        queryFn: async ({ signal }) => (await apiClient.get<Section[]>("/sections", { params, signal })).data,
      },
      {
        queryKey: ["grade-levels", schoolId, userId],
        queryFn: async ({ signal }) => (await apiClient.get<GradeLevel[]>("/grade-levels", { params, signal })).data,
      },
    ],
  });
  if (years.isLoading || sections.isLoading || grades.isLoading) {
    return <LoadingState label="Cargando años y secciones…" />;
  }
  const error = years.error ?? sections.error ?? grades.error;
  if (error) return <ErrorState error={error} />;
  const yearOptions = [...(years.data ?? [])].sort((a, b) => b.starts_on.localeCompare(a.starts_on));
  return (
    <div className="space-y-4">
      {canEnroll && <EnrollmentBatch
        years={yearOptions} initialYearId={yearId} sections={sections.data ?? []} grades={grades.data ?? []} schoolId={schoolId}
      />}
      <YearClosure years={yearOptions} schoolId={schoolId} initialYearId={yearId} />
    </div>
  );
}

function EnrollmentBatch({ years, sections, grades, schoolId, initialYearId }: {
  years: AcademicYear[]; sections: Section[]; grades: GradeLevel[]; schoolId: string; initialYearId: string;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"import" | "move">("import");
  const initialTarget = years.find((year) => year.id === initialYearId && year.status === "active");
  const [source, setSource] = useState({ ...blankSelection, yearId: initialYearId });
  const [target, setTarget] = useState({ ...blankSelection, yearId: initialTarget?.id ?? "" });
  const [start, setStart] = useState(initialTarget?.starts_on ?? "");
  const [includeCourses, setIncludeCourses] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [reviewed, setReviewed] = useState<{ input: BatchInput; result: BatchPreview }>();
  const [success, setSuccess] = useState<number>();
  const params = { school_id: schoolId };
  const transfer = mode === "move" && source.yearId !== "" && source.yearId === target.yearId;

  const preview = useMutation({
    mutationFn: async () => {
      if (file && file.size > 120000) throw new Error("El CSV debe pesar como máximo 120 KB.");
      const input: BatchInput = {
        target_section_id: target.sectionId,
        source_section_id: mode === "move" ? source.sectionId : undefined,
        starts_on: start,
        include_courses: includeCourses,
        csv_text: await file?.text(),
      };
      const { data } = await apiClient.post<BatchPreview>("/enrollments/batch/preview", input, { params });
      return { input, result: data };
    },
    onSuccess: setReviewed,
  });
  const apply = useMutation({
    mutationFn: async ({ input, result }: NonNullable<typeof reviewed>) =>
      (await apiClient.post<BatchPreview>("/enrollments/batch/apply", {
        ...input, preview_token: result.preview_token,
      }, { params })).data,
    onSuccess: async (result) => {
      setSuccess(result.applied);
      setReviewed(undefined);
      await Promise.all(["students", "courses", "academic-years", "reports"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] })));
    },
  });
  const busy = preview.isPending || apply.isPending;
  const actionable = reviewed?.result.rows.filter((row) => row.action !== "existing" && row.action !== "error").length ?? 0;
  const hasErrors = reviewed?.result.rows.some((row) => row.action === "error") ?? false;

  function resetReview() {
    setReviewed(undefined);
    setSuccess(undefined);
    preview.reset();
    apply.reset();
  }

  function changeTarget(next: Selection) {
    if (next.yearId !== target.yearId) {
      const year = years.find((candidate) => candidate.id === next.yearId);
      const today = new Date();
      const localDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      setStart(year && mode === "move" && source.yearId === year.id && localDate >= year.starts_on && localDate <= year.ends_on
        ? localDate : year?.starts_on ?? "");
    }
    setTarget(next);
    resetReview();
  }

  return (
    <section className="space-y-4 rounded-xl border border-brand-100 bg-white p-4">
      <h2 className="font-display text-lg font-semibold text-brand-900">Matrícula masiva</h2>
      <form onSubmit={(event) => {
        event.preventDefault();
        resetReview();
        preview.mutate();
      }}>
        <fieldset disabled={busy} className="space-y-4">
          <Field label="Operación">
            <select className={inputClass} value={mode} onChange={(event) => {
              setMode(event.target.value === "move" ? "move" : "import");
              setFile(null);
              resetReview();
            }}>
              <option value="import">Importar alumnos desde CSV</option>
              <option value="move">Promover o trasladar desde otra sección</option>
            </select>
          </Field>
          {mode === "move" && (
            <SectionFields label="Origen" value={source} years={years} sections={sections} grades={grades}
              onChange={(value) => { setSource(value); resetReview(); }} />
          )}
          <SectionFields label="Destino" value={target} years={years.filter((year) => year.status === "active")}
            sections={sections.filter((section) => section.status === "active")} grades={grades}
            onChange={changeTarget} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={transfer ? "Fecha del traslado" : "Fecha de inicio de matrícula"}>
              <DatePicker value={start} onChange={(value) => { setStart(value); resetReview(); }} aria-required />
            </Field>
            <Field label={mode === "import" ? "Archivo CSV" : "CSV para seleccionar alumnos (opcional)"}>
              <input key={mode} type="file" accept=".csv,text/csv" required={mode === "import"} className={inputClass}
                onChange={(event) => { setFile(event.target.files?.[0] ?? null); resetReview(); }} />
            </Field>
          </div>
          <p className="text-sm text-slate-600">
            {mode === "import"
              ? "Usa la matrícula para identificar al alumno. Para crear un perfil nuevo, incluye sus nombres y apellidos."
              : "Sin CSV, se incluyen todos los alumnos de la sección de origen. En el mismo año se registra un traslado; hacia otro año se crea una nueva matrícula."}
          </p>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" className="focus-ring accent-brand-600" checked={includeCourses}
              onChange={(event) => { setIncludeCourses(event.target.checked); resetReview(); }} />
            Inscribir en todos los cursos activos de destino
          </label>
          <div className="flex flex-wrap gap-2">
            <a className={secondaryClass} download="plantilla-matricula.csv"
              href="data:text/csv;charset=utf-8,%EF%BB%BFmatricula%2Cnombres%2Capellidos%0D%0A">
              Descargar plantilla CSV
            </a>
            <button className={primaryClass} type="submit" disabled={
              !target.sectionId || !start || (mode === "move" ? !source.sectionId : !file)
            }>
              {preview.isPending ? "Revisando…" : "Generar vista previa"}
            </button>
          </div>
        </fieldset>
      </form>
      {preview.isError && <ErrorState error={preview.error} />}
      {apply.isError && <ErrorState error={apply.error} />}
      {success !== undefined && (
        <p role="status" className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">
          Matrículas registradas: {success}.
        </p>
      )}
      {reviewed && (
        <div className="space-y-3 border-t border-brand-100 pt-4">
          <h3 className="font-semibold text-brand-900">Vista previa</h3>
          <p className="text-sm text-slate-600">
            Alumnos por matricular o trasladar: {actionable}. Cursos de destino por alumno: {reviewed.result.course_count}.
          </p>
          {reviewed.result.rows.length === 0 && <p className="text-sm text-slate-600">La sección de origen no tiene matrículas activas.</p>}
          {reviewed.result.rows.length > 0 && (
            <div className="max-h-96 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-brand-50">
                  <tr>{["Fila", "Matrícula", "Alumno", "Resultado"].map((label) =>
                    <th key={label} scope="col" className="px-2 py-1.5">{label}</th>)}</tr>
                </thead>
                <tbody>
                  {reviewed.result.rows.map((row) => (
                    <tr key={row.line} className="border-b border-brand-50">
                      <td className="px-2 py-1.5">{row.line}</td>
                      <td className="px-2 py-1.5">{row.student_number || "—"}</td>
                      <td className="px-2 py-1.5">{row.name || "—"}</td>
                      <td className={`px-2 py-1.5 ${row.action === "error" ? "text-red-700" : ""}`}>
                        {actions[row.action]}{row.message && ` · ${row.message}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {hasErrors && <p role="status" className="text-sm text-red-700">Corrige las filas indicadas y genera otra vista previa.</p>}
          <button type="button" className={primaryClass} disabled={busy || hasErrors || !actionable}
            onClick={() => apply.mutate(reviewed)}>
            {apply.isPending ? "Registrando…" : "Confirmar lote"}
          </button>
          {apply.isError && (
            <button type="button" className={`ml-2 ${secondaryClass}`} disabled={busy} onClick={() => {
              resetReview();
              preview.mutate();
            }}>Volver a revisar</button>
          )}
        </div>
      )}
    </section>
  );
}

function SectionFields({ label, value, years, sections, grades, onChange }: {
  label: string; value: Selection; years: AcademicYear[]; sections: Section[]; grades: GradeLevel[];
  onChange: (value: Selection) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={`Año de ${label.toLowerCase()}`}>
        <select required className={inputClass} value={value.yearId}
          onChange={(event) => onChange({ yearId: event.target.value, sectionId: "" })}>
          <option value="">Selecciona un año…</option>
          {years.map((year) => <option key={year.id} value={year.id}>{year.label}</option>)}
        </select>
      </Field>
      <Field label={`Sección de ${label.toLowerCase()}`}>
        <select required className={inputClass} value={value.sectionId}
          onChange={(event) => onChange({ ...value, sectionId: event.target.value })}>
          <option value="">Selecciona una sección…</option>
          {sections.filter((section) => section.academic_year_id === value.yearId).map((section) => (
            <option key={section.id} value={section.id}>
              {grades.find((grade) => grade.id === section.grade_level_id)?.name ?? "Grado"} · {section.name}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}

function YearClosure({ years, schoolId, initialYearId }: { years: AcademicYear[]; schoolId: string; initialYearId: string }) {
  const queryClient = useQueryClient();
  const [yearId, setYearId] = useState(initialYearId);
  const [confirm, setConfirm] = useState(false);
  const queryKey = ["academic-years", schoolId, yearId, "closure"];
  const params = { school_id: schoolId };
  const closure = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await apiClient.get<ClosurePreview>(
      `/academic-years/${yearId}/closure`, { params, signal },
    )).data,
    enabled: Boolean(yearId),
  });
  const close = useMutation({
    mutationFn: async () => (await apiClient.post<ClosurePreview>(
      `/academic-years/${yearId}/closure`, undefined, { params },
    )).data,
    onSuccess: async (result) => {
      queryClient.setQueryData(queryKey, result);
      setConfirm(false);
      await queryClient.invalidateQueries({ queryKey: ["academic-years"] });
    },
  });

  return (
    <section className="space-y-3 rounded-xl border border-brand-100 bg-white p-4">
      <h2 className="font-display text-lg font-semibold text-brand-900">Cierre de año académico</h2>
      <div className="max-w-xs">
        <Field label="Año que deseas cerrar">
          <select value={yearId} className={inputClass} disabled={close.isPending}
            onChange={(event) => { setYearId(event.target.value); setConfirm(false); close.reset(); }}>
            <option value="">Selecciona un año…</option>
            {years.map((year) => <option key={year.id} value={year.id}>{year.label}</option>)}
          </select>
        </Field>
      </div>
      {closure.isLoading && <LoadingState label="Cargando resumen del año…" />}
      {closure.isError && <ErrorState error={closure.error} />}
      {close.isError && <ErrorState error={close.error} />}
      {closure.data && (
        <>
          <p className="text-sm text-slate-700">
            {closure.data.year_label} · {closure.data.students} alumnos · {closure.data.courses} cursos
          </p>
          {closure.data.status === "archived" ? (
            <p role="status" className="text-sm font-medium text-brand-900">Año cerrado.</p>
          ) : (
            <>
              <p className="text-sm text-slate-600">
                El cierre archiva el año y bloquea nuevas matrículas. Se conservan los cursos, las notas y las inscripciones existentes.
              </p>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" className="focus-ring accent-brand-600" checked={confirm}
                  onChange={(event) => setConfirm(event.target.checked)} />
                Confirmo el cierre de {closure.data.year_label}
              </label>
              <button type="button" className={primaryClass} disabled={!confirm || close.isPending}
                onClick={() => close.mutate()}>{close.isPending ? "Cerrando…" : "Cerrar año"}</button>
            </>
          )}
        </>
      )}
    </section>
  );
}
