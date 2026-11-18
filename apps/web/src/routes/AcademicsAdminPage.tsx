import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { CourseYearControls, useCourseYears } from "../components/CourseYearControls";
import { apiClient } from "../lib/apiClient";
import { formatDateOnly, formatTimeOnly } from "../lib/dates";
import type {
  AcademicYear,
  Course,
  CourseModality,
  CourseScheduleSlot,
  EnrollmentRecord,
  GradeLevel,
  GradingPeriod,
  Permissions,
  Rubric,
  RubricCriterion,
  Section,
  StudentProfile,
  Subject,
  SubjectGradeLevel,
  Teacher,
} from "../lib/types";
import { ErrorState, ForbiddenState, LoadingState } from "../components/States";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { StatusBadge } from "../components/StatusBadge";
import { CloseIcon, PencilIcon } from "../components/icons";
import { DatePicker } from "../components/DatePicker";

// Panel de administración académica: pestañas horizontales dentro de un mismo
// módulo (aula_virtual_linares_agente_v2/02-PANTALLAS-Y-FLUJOS.md §1: "la
// navegación de «Academia» puede contar también con pestañas horizontales dentro
// del módulo... sin duplicar botones de creación"). El estado de la pestaña activa
// vive en el query param `tab` para que el dashboard pueda enlazar directo a una.
type TabKey =
  | "years"
  | "periods"
  | "grades"
  | "subjects"
  | "sections"
  | "courses"
  | "enrollments";

const TABS: { key: TabKey; label: string }[] = [
  { key: "years", label: "Años académicos" },
  { key: "periods", label: "Períodos" },
  { key: "grades", label: "Grados" },
  { key: "subjects", label: "Materias" },
  { key: "sections", label: "Secciones" },
  { key: "courses", label: "Cursos" },
  { key: "enrollments", label: "Inscripciones" },
];

export function AcademicsAdminPage() {
  const { data: permissions, isLoading, error } = useQuery<Permissions>({
    queryKey: ["me", "permissions"],
    queryFn: async () => (await apiClient.get("/me/permissions")).data,
  });
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = (searchParams.get("tab") as TabKey | null) ?? "years";

  if (isLoading) return <LoadingState label="Cargando…" />;
  if (error) return <ErrorState error={error} />;
  if (!permissions?.permissions.includes("academics:manage")) {
    return (
      <ForbiddenState message="Solo administración escolar o coordinación pueden gestionar la estructura académica." />
    );
  }

  return (
    <div className="space-y-4">
      <Breadcrumbs items={[{ label: "Administración", to: "/admin" }, { label: "Academia" }]} />
      <div>
        <h1 className="font-display text-2xl font-bold text-brand-900">Academia</h1>
        <p className="text-sm text-brand-700">
          Gestiona años académicos, períodos, grados, materias, secciones, cursos e
          inscripciones. La rúbrica de evaluación de cada materia se vincula y configura por
          grado, en la pestaña "Grados".
        </p>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-brand-100" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setSearchParams({ tab: t.key })}
            className={`focus-ring rounded-t-md px-3 py-2 text-sm font-medium ${
              tab === t.key
                ? "border-b-2 border-brand-600 text-brand-900"
                : "text-brand-700 hover:text-brand-900"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "years" && <AcademicYearsSection />}
      {tab === "periods" && <GradingPeriodsSection />}
      {tab === "grades" && <GradeLevelsSection />}
      {tab === "subjects" && <SubjectsSection />}
      {tab === "sections" && <SectionsSection />}
      {tab === "courses" && <CoursesSection />}
      {tab === "enrollments" && <EnrollmentsSection />}
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-brand-100 bg-white p-4">
      <h2 className="mb-3 text-sm font-semibold text-brand-900">{title}</h2>
      {children}
    </section>
  );
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
      {children}
      {error && <p className="mt-0.5 text-xs text-red-600">{error}</p>}
    </div>
  );
}

const inputClass = "focus-ring w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm";
const th = "px-2 py-1.5 text-left text-xs font-medium text-brand-700";
const td = "px-2 py-1.5 text-sm text-slate-700";
const rowActionBtn =
  "focus-ring rounded-md border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-100";
const rowIconBtn = "focus-ring rounded-md border border-slate-300 p-1 hover:bg-slate-100";

function ArchiveActivateButtons({
  status,
  onArchive,
  onActivate,
  disabled,
}: {
  status: string;
  onArchive: () => void;
  onActivate: () => void;
  disabled?: boolean;
}) {
  return status === "archived" ? (
    <button type="button" onClick={onActivate} disabled={disabled} className={rowActionBtn}>
      Reactivar
    </button>
  ) : (
    <button type="button" onClick={onArchive} disabled={disabled} className={rowActionBtn}>
      Archivar
    </button>
  );
}

// --- Años académicos ---------------------------------------------------

const yearSchema = z
  .object({
    label: z.string().min(1, "Requerido."),
    starts_on: z.string().min(1, "Requerido."),
    ends_on: z.string().min(1, "Requerido."),
  })
  .refine((v) => v.ends_on > v.starts_on, {
    message: "Debe ser posterior al inicio.",
    path: ["ends_on"],
  });
type YearForm = z.infer<typeof yearSchema>;

function AcademicYearsSection() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery<AcademicYear[]>({
    queryKey: ["academic-years"],
    queryFn: async () => (await apiClient.get("/academic-years")).data,
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isSubmitting },
  } = useForm<YearForm>({ resolver: zodResolver(yearSchema) });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["academic-years"] });

  const createMutation = useMutation({
    mutationFn: async (values: YearForm) => (await apiClient.post("/academic-years", values)).data,
    onSuccess: () => {
      invalidate();
      reset();
    },
  });

  const statusMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "archive" | "activate" }) =>
      (await apiClient.post(`/academic-years/${id}/${action}`)).data,
    onSuccess: invalidate,
  });

  return (
    <Card title="Años académicos">
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-3 sm:grid-cols-4"
        noValidate
      >
        <Field label="Etiqueta (ej. 2027)" error={errors.label?.message}>
          <input className={inputClass} {...register("label")} />
        </Field>
        <Field label="Inicio" error={errors.starts_on?.message}>
          <Controller
            control={control}
            name="starts_on"
            render={({ field }) => (
              <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
            )}
          />
        </Field>
        <Field label="Fin" error={errors.ends_on?.message}>
          <Controller
            control={control}
            name="ends_on"
            render={({ field }) => (
              <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
            )}
          />
        </Field>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={isSubmitting}
            className="focus-ring w-full rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Crear
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {isLoading && <LoadingState label="Cargando años…" />}
      {error && <ErrorState error={error} />}
      {data && data.length === 0 && <p className="mt-3 text-sm text-slate-500">Sin años todavía.</p>}
      {data && data.length > 0 && (
        <div className="overflow-x-auto">
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100">
              <th className={th}>Etiqueta</th>
              <th className={th}>Inicio</th>
              <th className={th}>Fin</th>
              <th className={th}>Estado</th>
              <th className={th}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {data.map((year) =>
              editingId === year.id ? (
                <YearEditRow
                  key={year.id}
                  year={year}
                  onCancel={() => setEditingId(null)}
                  onSaved={() => {
                    invalidate();
                    setEditingId(null);
                  }}
                />
              ) : (
                <tr key={year.id} className="border-b border-slate-100">
                  <td className={td}>{year.label}</td>
                  <td className={td}>{formatDateOnly(year.starts_on)}</td>
                  <td className={td}>{formatDateOnly(year.ends_on)}</td>
                  <td className={td}>
                    <StatusBadge status={year.status} />
                  </td>
                  <td className={`${td} space-x-2`}>
                    <button
                      type="button"
                      onClick={() => setEditingId(year.id)}
                      title="Editar"
                      aria-label={`Editar ${year.label}`}
                      className={rowIconBtn}
                    >
                      <PencilIcon />
                    </button>
                    <ArchiveActivateButtons
                      status={year.status}
                      disabled={statusMutation.isPending}
                      onArchive={() => statusMutation.mutate({ id: year.id, action: "archive" })}
                      onActivate={() => statusMutation.mutate({ id: year.id, action: "activate" })}
                    />
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        </div>
      )}
      {statusMutation.isError && <ErrorState error={statusMutation.error} />}
    </Card>
  );
}

function YearEditRow({
  year,
  onCancel,
  onSaved,
}: {
  year: AcademicYear;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm<YearForm>({
    resolver: zodResolver(yearSchema),
    defaultValues: { label: year.label, starts_on: year.starts_on, ends_on: year.ends_on },
  });
  const mutation = useMutation({
    mutationFn: async (values: YearForm) =>
      (await apiClient.patch(`/academic-years/${year.id}`, values)).data,
    onSuccess: onSaved,
  });

  return (
    <tr className="border-b border-slate-100 bg-brand-50/40">
      <td colSpan={5} className="p-2">
        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="grid gap-2 sm:grid-cols-4"
          noValidate
        >
          <Field label="Etiqueta" error={errors.label?.message}>
            <input className={inputClass} {...register("label")} />
          </Field>
          <Field label="Inicio" error={errors.starts_on?.message}>
            <Controller
              control={control}
              name="starts_on"
              render={({ field }) => (
                <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
              )}
            />
          </Field>
          <Field label="Fin" error={errors.ends_on?.message}>
            <Controller
              control={control}
              name="ends_on"
              render={({ field }) => (
                <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
              )}
            />
          </Field>
          <div className="flex items-end gap-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
            >
              Guardar
            </button>
            <button type="button" onClick={onCancel} className={rowActionBtn}>
              Cancelar
            </button>
          </div>
          {mutation.isError && (
            <div className="sm:col-span-4">
              <ErrorState error={mutation.error} />
            </div>
          )}
        </form>
      </td>
    </tr>
  );
}

// --- Períodos --------------------------------------------------------------
// Período de evaluación dentro de un año académico (ej. "Primer bimestre"):
// es donde cuelga la rúbrica de cada materia-grado (pestaña "Materias por
// grado" más abajo) — ver app/modules/grading en el backend.

const periodSchema = z
  .object({
    academic_year_id: z.string().min(1, "Requerido."),
    name: z.string().min(1, "Requerido."),
    starts_on: z.string().min(1, "Requerido."),
    ends_on: z.string().min(1, "Requerido."),
  })
  .refine((v) => v.ends_on > v.starts_on, {
    message: "Debe ser posterior al inicio.",
    path: ["ends_on"],
  });
type PeriodForm = z.infer<typeof periodSchema>;

const periodEditSchema = z
  .object({
    name: z.string().min(1, "Requerido."),
    starts_on: z.string().min(1, "Requerido."),
    ends_on: z.string().min(1, "Requerido."),
  })
  .refine((v) => v.ends_on > v.starts_on, {
    message: "Debe ser posterior al inicio.",
    path: ["ends_on"],
  });
type PeriodEditForm = z.infer<typeof periodEditSchema>;

function GradingPeriodsSection() {
  const queryClient = useQueryClient();
  const years = useQuery<AcademicYear[]>({
    queryKey: ["academic-years"],
    queryFn: async () => (await apiClient.get("/academic-years")).data,
  });
  const { data, isLoading, error } = useQuery<GradingPeriod[]>({
    queryKey: ["grading-periods"],
    queryFn: async () => (await apiClient.get("/grading-periods")).data,
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isSubmitting },
  } = useForm<PeriodForm>({ resolver: zodResolver(periodSchema) });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["grading-periods"] });

  const createMutation = useMutation({
    mutationFn: async (values: PeriodForm) => (await apiClient.post("/grading-periods", values)).data,
    onSuccess: () => {
      invalidate();
      reset();
    },
  });

  const statusMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "archive" | "activate" }) =>
      (await apiClient.post(`/grading-periods/${id}/${action}`)).data,
    onSuccess: invalidate,
  });

  const yearLabel = (id: string) => years.data?.find((y) => y.id === id)?.label ?? id.slice(0, 8);
  const canCreate = (years.data?.length ?? 0) > 0;

  return (
    <Card title="Períodos">
      {!canCreate && (
        <p className="mb-3 text-xs text-slate-500">
          Crea al menos un año académico antes de agregar períodos.
        </p>
      )}
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-3 sm:grid-cols-4"
        noValidate
      >
        <Field label="Año académico" error={errors.academic_year_id?.message}>
          <select className={inputClass} {...register("academic_year_id")}>
            <option value="">Selecciona…</option>
            {years.data?.map((year) => (
              <option key={year.id} value={year.id}>
                {year.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Nombre (ej. Primer bimestre)" error={errors.name?.message}>
          <input className={inputClass} {...register("name")} />
        </Field>
        <Field label="Inicio" error={errors.starts_on?.message}>
          <Controller
            control={control}
            name="starts_on"
            render={({ field }) => (
              <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
            )}
          />
        </Field>
        <Field label="Fin" error={errors.ends_on?.message}>
          <Controller
            control={control}
            name="ends_on"
            render={({ field }) => (
              <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
            )}
          />
        </Field>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={isSubmitting || !canCreate}
            className="focus-ring w-full rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Crear
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {isLoading && <LoadingState label="Cargando períodos…" />}
      {error && <ErrorState error={error} />}
      {data && data.length === 0 && <p className="mt-3 text-sm text-slate-500">Sin períodos todavía.</p>}
      {data && data.length > 0 && (
        <div className="overflow-x-auto">
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100">
              <th className={th}>Año</th>
              <th className={th}>Nombre</th>
              <th className={th}>Inicio</th>
              <th className={th}>Fin</th>
              <th className={th}>Estado</th>
              <th className={th}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {data.map((period) =>
              editingId === period.id ? (
                <PeriodEditRow
                  key={period.id}
                  period={period}
                  onCancel={() => setEditingId(null)}
                  onSaved={() => {
                    invalidate();
                    setEditingId(null);
                  }}
                />
              ) : (
                <tr key={period.id} className="border-b border-slate-100">
                  <td className={td}>{yearLabel(period.academic_year_id)}</td>
                  <td className={td}>{period.name}</td>
                  <td className={td}>{formatDateOnly(period.starts_on)}</td>
                  <td className={td}>{formatDateOnly(period.ends_on)}</td>
                  <td className={td}>
                    <StatusBadge status={period.status} />
                  </td>
                  <td className={`${td} space-x-2`}>
                    <button
                      type="button"
                      onClick={() => setEditingId(period.id)}
                      title="Editar"
                      aria-label={`Editar ${period.name}`}
                      className={rowIconBtn}
                    >
                      <PencilIcon />
                    </button>
                    <ArchiveActivateButtons
                      status={period.status}
                      disabled={statusMutation.isPending}
                      onArchive={() => statusMutation.mutate({ id: period.id, action: "archive" })}
                      onActivate={() => statusMutation.mutate({ id: period.id, action: "activate" })}
                    />
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        </div>
      )}
      {statusMutation.isError && <ErrorState error={statusMutation.error} />}
    </Card>
  );
}

function PeriodEditRow({
  period,
  onCancel,
  onSaved,
}: {
  period: GradingPeriod;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm<PeriodEditForm>({
    resolver: zodResolver(periodEditSchema),
    defaultValues: { name: period.name, starts_on: period.starts_on, ends_on: period.ends_on },
  });
  const mutation = useMutation({
    mutationFn: async (values: PeriodEditForm) =>
      (await apiClient.patch(`/grading-periods/${period.id}`, values)).data,
    onSuccess: onSaved,
  });

  return (
    <tr className="border-b border-slate-100 bg-brand-50/40">
      <td colSpan={6} className="p-2">
        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="grid gap-2 sm:grid-cols-4"
          noValidate
        >
          <Field label="Nombre" error={errors.name?.message}>
            <input className={inputClass} {...register("name")} />
          </Field>
          <Field label="Inicio" error={errors.starts_on?.message}>
            <Controller
              control={control}
              name="starts_on"
              render={({ field }) => (
                <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
              )}
            />
          </Field>
          <Field label="Fin" error={errors.ends_on?.message}>
            <Controller
              control={control}
              name="ends_on"
              render={({ field }) => (
                <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
              )}
            />
          </Field>
          <div className="flex items-end gap-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
            >
              Guardar
            </button>
            <button type="button" onClick={onCancel} className={rowActionBtn}>
              Cancelar
            </button>
          </div>
          {mutation.isError && (
            <div className="sm:col-span-4">
              <ErrorState error={mutation.error} />
            </div>
          )}
        </form>
      </td>
    </tr>
  );
}

// --- Grados --------------------------------------------------------------

// sort_order se mantiene como string en el formulario y se convierte a número solo
// al enviar (mismo motivo que max_score en CourseDetailPage.tsx: evita el desajuste
// de tipos input/output de z.transform con el resolver de react-hook-form).
const gradeSchema = z.object({
  name: z.string().min(1, "Requerido."),
  sort_order: z.string().min(1, "Requerido."),
});
type GradeForm = z.infer<typeof gradeSchema>;

function GradeLevelsSection() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery<GradeLevel[]>({
    queryKey: ["grade-levels"],
    queryFn: async () => (await apiClient.get("/grade-levels")).data,
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<GradeForm>({ resolver: zodResolver(gradeSchema), defaultValues: { sort_order: "1" } });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["grade-levels"] });

  const createMutation = useMutation({
    mutationFn: async (values: GradeForm) =>
      (
        await apiClient.post("/grade-levels", {
          name: values.name,
          sort_order: Number(values.sort_order),
        })
      ).data,
    onSuccess: () => {
      invalidate();
      reset();
    },
  });

  const statusMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "archive" | "activate" }) =>
      (await apiClient.post(`/grade-levels/${id}/${action}`)).data,
    onSuccess: invalidate,
  });

  return (
    <Card title="Grados">
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-3 sm:grid-cols-4"
        noValidate
      >
        <Field label="Nombre (ej. Sexto grado)" error={errors.name?.message}>
          <input className={inputClass} {...register("name")} />
        </Field>
        <Field label="Orden" error={errors.sort_order?.message}>
          <input type="number" min={1} className={inputClass} {...register("sort_order")} />
        </Field>
        <div className="flex items-end sm:col-span-2">
          <button
            type="submit"
            disabled={isSubmitting}
            className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Crear
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {isLoading && <LoadingState label="Cargando grados…" />}
      {error && <ErrorState error={error} />}
      {data && data.length === 0 && <p className="mt-3 text-sm text-slate-500">Sin grados todavía.</p>}
      {data && data.length > 0 && (
        <div className="overflow-x-auto">
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100">
              <th className={th}>Nombre</th>
              <th className={th}>Orden</th>
              <th className={th}>Estado</th>
              <th className={th}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {data
              .slice()
              .sort((a, b) => a.sort_order - b.sort_order)
              .map((grade) =>
                editingId === grade.id ? (
                  <GradeEditRow
                    key={grade.id}
                    grade={grade}
                    onCancel={() => setEditingId(null)}
                    onSaved={() => {
                      invalidate();
                      setEditingId(null);
                    }}
                  />
                ) : (
                  <GradeRow
                    key={grade.id}
                    grade={grade}
                    expanded={expandedId === grade.id}
                    onToggleExpanded={() =>
                      setExpandedId((id) => (id === grade.id ? null : grade.id))
                    }
                    onEdit={() => setEditingId(grade.id)}
                    statusMutationPending={statusMutation.isPending}
                    onArchive={() => statusMutation.mutate({ id: grade.id, action: "archive" })}
                    onActivate={() => statusMutation.mutate({ id: grade.id, action: "activate" })}
                  />
                ),
              )}
          </tbody>
        </table>
        </div>
      )}
      {statusMutation.isError && <ErrorState error={statusMutation.error} />}
    </Card>
  );
}

function GradeEditRow({
  grade,
  onCancel,
  onSaved,
}: {
  grade: GradeLevel;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<GradeForm>({
    resolver: zodResolver(gradeSchema),
    defaultValues: { name: grade.name, sort_order: String(grade.sort_order) },
  });
  const mutation = useMutation({
    mutationFn: async (values: GradeForm) =>
      (
        await apiClient.patch(`/grade-levels/${grade.id}`, {
          name: values.name,
          sort_order: Number(values.sort_order),
        })
      ).data,
    onSuccess: onSaved,
  });

  return (
    <tr className="border-b border-slate-100 bg-brand-50/40">
      <td colSpan={4} className="p-2">
        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="grid gap-2 sm:grid-cols-4"
          noValidate
        >
          <Field label="Nombre" error={errors.name?.message}>
            <input className={inputClass} {...register("name")} />
          </Field>
          <Field label="Orden" error={errors.sort_order?.message}>
            <input type="number" min={1} className={inputClass} {...register("sort_order")} />
          </Field>
          <div className="flex items-end gap-2 sm:col-span-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
            >
              Guardar
            </button>
            <button type="button" onClick={onCancel} className={rowActionBtn}>
              Cancelar
            </button>
          </div>
          {mutation.isError && (
            <div className="sm:col-span-4">
              <ErrorState error={mutation.error} />
            </div>
          )}
        </form>
      </td>
    </tr>
  );
}

function GradeRow({
  grade,
  expanded,
  onToggleExpanded,
  onEdit,
  statusMutationPending,
  onArchive,
  onActivate,
}: {
  grade: GradeLevel;
  expanded: boolean;
  onToggleExpanded: () => void;
  onEdit: () => void;
  statusMutationPending: boolean;
  onArchive: () => void;
  onActivate: () => void;
}) {
  return (
    <>
      <tr className="border-b border-slate-100">
        <td className={td}>{grade.name}</td>
        <td className={td}>{grade.sort_order}</td>
        <td className={td}>
          <StatusBadge status={grade.status} />
        </td>
        <td className={`${td} space-x-2 whitespace-nowrap`}>
          <button type="button" onClick={onToggleExpanded} className={rowActionBtn}>
            {expanded ? "Cerrar" : "Materias y rúbricas"}
          </button>
          <button
            type="button"
            onClick={onEdit}
            title="Editar"
            aria-label={`Editar ${grade.name}`}
            className={rowIconBtn}
          >
            <PencilIcon />
          </button>
          <ArchiveActivateButtons
            status={grade.status}
            disabled={statusMutationPending}
            onArchive={onArchive}
            onActivate={onActivate}
          />
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-slate-100 bg-brand-50/40">
          <td colSpan={4} className="p-3">
            <GradeSubjectsPanel gradeLevel={grade} />
          </td>
        </tr>
      )}
    </>
  );
}

// Materias vinculadas a un grado puntual (sección nueva, notas): al entrar al
// detalle de un grado se gestionan aquí las materias que dicta, una fila por
// año académico (`SubjectGradeLevel`, versionado por año — ver
// app/modules/academics/models.py). Es donde más adelante cuelga la rúbrica de
// evaluación de cada materia (ver app/modules/grading en el backend); por eso
// vive dentro del detalle del grado y no como catálogo aparte.
const gradeSubjectSchema = z.object({
  academic_year_id: z.string().min(1, "Requerido."),
  subject_id: z.string().min(1, "Requerido."),
});
type GradeSubjectForm = z.infer<typeof gradeSubjectSchema>;

function GradeSubjectsPanel({ gradeLevel }: { gradeLevel: GradeLevel }) {
  const queryClient = useQueryClient();
  const years = useQuery<AcademicYear[]>({
    queryKey: ["academic-years"],
    queryFn: async () => (await apiClient.get("/academic-years")).data,
  });
  const subjects = useQuery<Subject[]>({
    queryKey: ["subjects"],
    queryFn: async () => (await apiClient.get("/subjects")).data,
  });
  const subjectGradeLevels = useQuery<SubjectGradeLevel[]>({
    queryKey: ["subject-grade-levels"],
    queryFn: async () => (await apiClient.get("/subject-grade-levels")).data,
  });
  const sections = useQuery<Section[]>({
    queryKey: ["sections"],
    queryFn: async () => (await apiClient.get("/sections")).data,
  });
  const courses = useQuery<Course[]>({
    queryKey: ["courses"],
    queryFn: async () => (await apiClient.get("/courses")).data,
  });
  const teachers = useQuery<Teacher[]>({
    queryKey: ["teachers"],
    queryFn: async () => (await apiClient.get("/teachers")).data,
  });
  const [detailRowId, setDetailRowId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<GradeSubjectForm>({ resolver: zodResolver(gradeSubjectSchema) });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["subject-grade-levels"] });

  const createMutation = useMutation({
    mutationFn: async (values: GradeSubjectForm) =>
      (
        await apiClient.post("/subject-grade-levels", {
          ...values,
          grade_level_id: gradeLevel.id,
        })
      ).data,
    onSuccess: () => {
      invalidate();
      reset();
    },
  });

  const statusMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "archive" | "activate" }) =>
      (await apiClient.post(`/subject-grade-levels/${id}/${action}`)).data,
    onSuccess: invalidate,
  });

  const rows = subjectGradeLevels.data?.filter((row) => row.grade_level_id === gradeLevel.id) ?? [];
  const yearLabel = (id: string) => years.data?.find((y) => y.id === id)?.label ?? id.slice(0, 8);
  const subjectName = (id: string) => subjects.data?.find((s) => s.id === id)?.name ?? id.slice(0, 8);
  const canCreate = (years.data?.length ?? 0) > 0 && (subjects.data?.length ?? 0) > 0;

  return (
    <div>
      <p className="mb-2 text-sm font-semibold text-brand-900">
        Materias de {gradeLevel.name}
      </p>
      {!canCreate && (
        <p className="mb-2 text-xs text-slate-500">
          Crea al menos un año académico y una materia (pestaña "Materias") antes de vincularlas
          a este grado.
        </p>
      )}
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-2 sm:grid-cols-3"
        noValidate
      >
        <Field label="Año académico" error={errors.academic_year_id?.message}>
          <select className={inputClass} {...register("academic_year_id")}>
            <option value="">Selecciona…</option>
            {years.data?.map((year) => (
              <option key={year.id} value={year.id}>
                {year.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Materia" error={errors.subject_id?.message}>
          <select className={inputClass} {...register("subject_id")}>
            <option value="">Selecciona…</option>
            {subjects.data?.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={isSubmitting || !canCreate}
            className="focus-ring w-full rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Vincular materia
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {subjectGradeLevels.isLoading && <LoadingState label="Cargando materias…" />}
      {subjectGradeLevels.error && <ErrorState error={subjectGradeLevels.error} />}
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">Este grado todavía no tiene materias vinculadas.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-brand-100">
                <th className={th}>Materia</th>
                <th className={th}>Año</th>
                <th className={th}>Estado</th>
                <th className={th}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <SubjectGradeLevelRow
                  key={row.id}
                  row={row}
                  subjectName={subjectName}
                  yearLabel={yearLabel}
                  linkedCourseCount={
                    courses.data?.filter((course) => course.subject_grade_level_id === row.id)
                      .length ?? 0
                  }
                  onOpenDetail={() => setDetailRowId(row.id)}
                  statusMutationPending={statusMutation.isPending}
                  onArchive={() => statusMutation.mutate({ id: row.id, action: "archive" })}
                  onActivate={() => statusMutation.mutate({ id: row.id, action: "activate" })}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {statusMutation.isError && <ErrorState error={statusMutation.error} />}

      {detailRowId &&
        (() => {
          const detailRow = rows.find((row) => row.id === detailRowId);
          if (!detailRow) return null;
          return (
            <SubjectDetailModal
              row={detailRow}
              gradeLevel={gradeLevel}
              subjectName={subjectName}
              yearLabel={yearLabel}
              sections={sections.data ?? []}
              courses={courses.data ?? []}
              teachers={teachers.data ?? []}
              onCourseCreated={() => queryClient.invalidateQueries({ queryKey: ["courses"] })}
              onClose={() => setDetailRowId(null)}
            />
          );
        })()}
    </div>
  );
}

// Cursos de una materia-grado (sección nueva: "vincular cursos a las
// materias"): al expandir una fila se ve qué cursos (sección + docentes) ya
// dictan esta materia-grado puntual, y se puede crear uno nuevo directamente
// desde aquí sin ir a la pestaña "Cursos" — queda con `subject_grade_level_id`
// ya fijado, así el vínculo con la materia-grado (y su futura rúbrica, ver
// app/modules/grading) nunca se pierde de vista. Estos vínculos son los que
// luego determinan qué rúbrica/notas le corresponden a cada curso.
const gradeSubjectCourseSchema = z
  .object({
    section_id: z.string().min(1, "Requerido."),
    starts_on: z.string().min(1, "Requerido."),
    ends_on: z.string().min(1, "Requerido."),
    modality: z.enum(["virtual", "presencial", "mixto"]),
  })
  .refine((v) => v.ends_on > v.starts_on, {
    message: "Debe ser posterior a la fecha de inicio.",
    path: ["ends_on"],
  });
type GradeSubjectCourseForm = z.infer<typeof gradeSubjectCourseSchema>;

function SubjectGradeLevelRow({
  row,
  subjectName,
  yearLabel,
  linkedCourseCount,
  onOpenDetail,
  statusMutationPending,
  onArchive,
  onActivate,
}: {
  row: SubjectGradeLevel;
  subjectName: (id: string) => string;
  yearLabel: (id: string) => string;
  linkedCourseCount: number;
  onOpenDetail: () => void;
  statusMutationPending: boolean;
  onArchive: () => void;
  onActivate: () => void;
}) {
  return (
    <tr className="border-b border-slate-100">
      <td className={td}>{subjectName(row.subject_id)}</td>
      <td className={td}>{yearLabel(row.academic_year_id)}</td>
      <td className={td}>
        <StatusBadge status={row.status} />
      </td>
      <td className={`${td} space-x-2 whitespace-nowrap`}>
        <button type="button" onClick={onOpenDetail} className={rowActionBtn}>
          Ver cursos y rúbrica ({linkedCourseCount})
        </button>
        <ArchiveActivateButtons
          status={row.status}
          disabled={statusMutationPending}
          onArchive={onArchive}
          onActivate={onActivate}
        />
      </td>
    </tr>
  );
}

// Cuadro modal con el detalle de una materia-grado (sección nueva, usabilidad):
// antes esto vivía como una fila expandida dentro de la misma tabla, anidada
// dos niveles (grado -> materia -> cursos/rúbrica), lo que lo hacía fácil de
// pasar por alto. Un cuadro modal con dos secciones claramente tituladas
// ("Cursos vinculados" y "Rúbrica de evaluación") es más fácil de identificar
// de un vistazo que una fila más dentro de una tabla ya larga.
function SubjectDetailModal({
  row,
  gradeLevel,
  subjectName,
  yearLabel,
  sections,
  courses,
  teachers,
  onCourseCreated,
  onClose,
}: {
  row: SubjectGradeLevel;
  gradeLevel: GradeLevel;
  subjectName: (id: string) => string;
  yearLabel: (id: string) => string;
  sections: Section[];
  courses: Course[];
  teachers: Teacher[];
  onCourseCreated: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const [creating, setCreating] = useState(false);
  const linkedCourses = courses.filter((course) => course.subject_grade_level_id === row.id);
  const eligibleSections = sections.filter(
    (section) =>
      section.academic_year_id === row.academic_year_id && section.grade_level_id === row.grade_level_id,
  );
  const teacherNames = (course: Course) =>
    course.teacher_user_ids.length > 0
      ? course.teacher_user_ids
          .map((id) => teachers.find((t) => t.id === id)?.display_name ?? id.slice(0, 8))
          .join(", ")
      : "Sin asignar";

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isSubmitting },
  } = useForm<GradeSubjectCourseForm>({
    resolver: zodResolver(gradeSubjectCourseSchema),
    defaultValues: { modality: "virtual" },
  });
  const createMutation = useMutation({
    mutationFn: async (values: GradeSubjectCourseForm) =>
      (
        await apiClient.post("/courses", {
          ...values,
          subject_grade_level_id: row.id,
          academic_year_id: row.academic_year_id,
        })
      ).data,
    onSuccess: () => {
      onCourseCreated();
      reset({ modality: "virtual", section_id: "", starts_on: "", ends_on: "" });
      setCreating(false);
    },
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-brand-100 p-4">
          <div className="min-w-0">
            <p className="truncate font-display text-lg font-semibold text-brand-900">
              {subjectName(row.subject_id)}
            </p>
            <p className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
              {gradeLevel.name} · {yearLabel(row.academic_year_id)}
              <StatusBadge status={row.status} />
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Cerrar"
            aria-label="Cerrar"
            className="focus-ring shrink-0 rounded-md border border-slate-300 p-1.5 text-slate-600 hover:bg-slate-100"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          <section>
            <h3 className="mb-2 text-sm font-semibold text-brand-900">
              Cursos vinculados ({linkedCourses.length})
            </h3>
            {linkedCourses.length === 0 ? (
              <p className="text-xs text-slate-500">
                Todavía no hay cursos de {subjectName(row.subject_id)} para este grado/año.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="border-b border-brand-100">
                      <th className={th}>Sección</th>
                      <th className={th}>Docente(s)</th>
                      <th className={th}>Modalidad</th>
                      <th className={th}>Inicio</th>
                      <th className={th}>Fin</th>
                      <th className={th}>Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {linkedCourses.map((course) => {
                      const section = sections.find((s) => s.id === course.section_id);
                      return (
                        <tr key={course.id} className="border-b border-slate-100">
                          <td className={td}>{section ? section.name : course.section_id.slice(0, 8)}</td>
                          <td className={td}>{teacherNames(course)}</td>
                          <td className={td}>{COURSE_MODALITY_LABELS[course.modality]}</td>
                          <td className={td}>{formatDateOnly(course.starts_on)}</td>
                          <td className={td}>{formatDateOnly(course.ends_on)}</td>
                          <td className={td}>
                            <StatusBadge status={course.status} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-2">
              {creating ? (
                <form
                  onSubmit={handleSubmit((values) => createMutation.mutate(values))}
                  className="grid gap-2 sm:grid-cols-4"
                  noValidate
                >
                  <Field label="Sección" error={errors.section_id?.message}>
                    <select className={inputClass} {...register("section_id")}>
                      <option value="">Selecciona…</option>
                      {eligibleSections.map((section) => (
                        <option key={section.id} value={section.id}>
                          {gradeLevel.name} "{section.name}"
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Fecha de inicio" error={errors.starts_on?.message}>
                    <Controller
                      control={control}
                      name="starts_on"
                      render={({ field }) => (
                        <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
                      )}
                    />
                  </Field>
                  <Field label="Fecha de fin" error={errors.ends_on?.message}>
                    <Controller
                      control={control}
                      name="ends_on"
                      render={({ field }) => (
                        <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
                      )}
                    />
                  </Field>
                  <Field label="Modalidad" error={errors.modality?.message}>
                    <select className={inputClass} {...register("modality")}>
                      {COURSE_MODALITY_OPTIONS.map((modality) => (
                        <option key={modality} value={modality}>
                          {COURSE_MODALITY_LABELS[modality]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {eligibleSections.length === 0 && (
                    <p className="text-xs text-slate-500 sm:col-span-4">
                      No hay secciones de {gradeLevel.name} para el año de esta materia; crea una
                      en la pestaña "Secciones" primero.
                    </p>
                  )}
                  <div className="flex items-end gap-2 sm:col-span-4">
                    <button
                      type="submit"
                      disabled={isSubmitting || eligibleSections.length === 0}
                      className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
                    >
                      Crear curso
                    </button>
                    <button type="button" onClick={() => setCreating(false)} className={rowActionBtn}>
                      Cancelar
                    </button>
                  </div>
                  {createMutation.isError && (
                    <div className="sm:col-span-4">
                      <ErrorState error={createMutation.error} />
                    </div>
                  )}
                </form>
              ) : (
                <button type="button" onClick={() => setCreating(true)} className={rowActionBtn}>
                  + Nuevo curso
                </button>
              )}
            </div>
          </section>

          <section className="border-t border-brand-100 pt-4">
            <RubricPanel subjectGradeLevelId={row.id} academicYearId={row.academic_year_id} />
          </section>
        </div>
      </div>
    </div>
  );
}

// Rúbrica de evaluación de esta materia-grado (sección nueva, notas): vive
// aquí y no como pestaña aparte del módulo, igual que los cursos vinculados
// arriba (ver el comentario de GradeSubjectsPanel) — cuelga de la misma fila
// de SubjectGradeLevel, una rúbrica por período. La escala total es la suma
// de los `max_points` de los criterios activos, nunca un "sobre 10"/"sobre
// 100" fijo (docs/ASSUMPTIONS.md).
// El Salvador califica sobre 100 (docs/ASSUMPTIONS.md): la suma de los
// criterios activos nunca puede superarlo. El backend es quien de verdad lo
// exige (grading/service.py::_require_rubric_total_within_limit); esto es
// solo para que el error no sorprenda recién al enviar el formulario.
const MAX_RUBRIC_TOTAL_POINTS = 100;

const criterionSchema = z.object({
  name: z.string().min(1, "Requerido."),
  max_points: z
    .string()
    .min(1, "Requerido.")
    .refine((v) => Number(v) > 0, "Debe ser mayor que 0.")
    .refine((v) => Number(v) <= MAX_RUBRIC_TOTAL_POINTS, "No puede ser mayor a 100."),
});
type CriterionForm = z.infer<typeof criterionSchema>;

function RubricPanel({
  subjectGradeLevelId,
  academicYearId,
}: {
  subjectGradeLevelId: string;
  academicYearId: string;
}) {
  const queryClient = useQueryClient();
  const periods = useQuery<GradingPeriod[]>({
    queryKey: ["grading-periods"],
    queryFn: async () => (await apiClient.get("/grading-periods")).data,
  });
  const eligiblePeriods = periods.data?.filter((p) => p.academic_year_id === academicYearId) ?? [];
  const [periodId, setPeriodId] = useState<string>("");
  const activePeriodId = periodId || eligiblePeriods[0]?.id || "";

  const rubrics = useQuery<Rubric[]>({
    queryKey: ["subject-grade-level-rubrics", subjectGradeLevelId],
    queryFn: async () =>
      (await apiClient.get(`/subject-grade-levels/${subjectGradeLevelId}/rubrics`)).data,
  });
  const rubric = rubrics.data?.find((r) => r.grading_period_id === activePeriodId) ?? null;

  const criteria = useQuery<RubricCriterion[]>({
    queryKey: ["rubric-criteria", rubric?.id],
    queryFn: async () => (await apiClient.get(`/rubrics/${rubric!.id}/criteria`)).data,
    enabled: rubric !== null,
  });

  const invalidateRubrics = () =>
    queryClient.invalidateQueries({ queryKey: ["subject-grade-level-rubrics", subjectGradeLevelId] });
  const invalidateCriteria = () =>
    queryClient.invalidateQueries({ queryKey: ["rubric-criteria", rubric?.id] });

  const createRubricMutation = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post("/rubrics", {
          subject_grade_level_id: subjectGradeLevelId,
          grading_period_id: activePeriodId,
        })
      ).data,
    onSuccess: invalidateRubrics,
  });

  const rubricStatusMutation = useMutation({
    mutationFn: async (action: "archive" | "activate") =>
      (await apiClient.post(`/rubrics/${rubric!.id}/${action}`)).data,
    onSuccess: invalidateRubrics,
  });

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const deleteRubricMutation = useMutation({
    mutationFn: async () => (await apiClient.delete(`/rubrics/${rubric!.id}`)).data,
    onSuccess: () => {
      setConfirmingDelete(false);
      invalidateRubrics();
    },
  });

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CriterionForm>({ resolver: zodResolver(criterionSchema) });

  const activeCriteria = criteria.data?.filter((c) => c.status === "active") ?? [];
  const totalPoints = activeCriteria.reduce((sum, c) => sum + Number(c.max_points), 0);
  const remainingPoints = Math.max(0, MAX_RUBRIC_TOTAL_POINTS - totalPoints);

  const addCriterionMutation = useMutation({
    mutationFn: async (values: CriterionForm) =>
      (
        await apiClient.post(`/rubrics/${rubric!.id}/criteria`, {
          name: values.name,
          max_points: values.max_points,
          sort_order: criteria.data?.length ?? 0,
        })
      ).data,
    onSuccess: () => {
      invalidateCriteria();
      reset();
    },
  });

  function onSubmitCriterion(values: CriterionForm) {
    if (Number(values.max_points) > remainingPoints) {
      setError("max_points", {
        message: `Solo quedan ${remainingPoints} puntos disponibles en esta rúbrica (escala sobre 100).`,
      });
      return;
    }
    addCriterionMutation.mutate(values);
  }

  const criterionStatusMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "archive" | "activate" }) =>
      (await apiClient.post(`/rubrics/criteria/${id}/${action}`)).data,
    onSuccess: invalidateCriteria,
  });

  if (periods.isLoading) return <LoadingState label="Cargando períodos…" />;
  if (eligiblePeriods.length === 0) {
    return (
      <>
        <h3 className="mb-2 text-sm font-semibold text-brand-900">Rúbrica de evaluación</h3>
        <p className="text-xs text-slate-500">
          Crea al menos un período (pestaña "Períodos") para este año académico antes de definir
          una rúbrica.
        </p>
      </>
    );
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-brand-900">Rúbrica de evaluación</h3>
        <Field label="Período">
          <select
            className={inputClass}
            value={activePeriodId}
            onChange={(e) => setPeriodId(e.target.value)}
          >
            {eligiblePeriods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      </div>

      {rubrics.isLoading && <LoadingState label="Cargando rúbrica…" />}
      {rubrics.error && <ErrorState error={rubrics.error} />}

      {!rubrics.isLoading && !rubric && (
        <div>
          <p className="mb-2 text-xs text-slate-500">Todavía no hay rúbrica para este período.</p>
          <button
            type="button"
            onClick={() => createRubricMutation.mutate()}
            disabled={createRubricMutation.isPending}
            className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Crear rúbrica para este período
          </button>
          {createRubricMutation.isError && <ErrorState error={createRubricMutation.error} />}
        </div>
      )}

      {rubric && (
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <StatusBadge status={rubric.status} />
            <ArchiveActivateButtons
              status={rubric.status}
              disabled={rubricStatusMutation.isPending}
              onArchive={() => rubricStatusMutation.mutate("archive")}
              onActivate={() => rubricStatusMutation.mutate("activate")}
            />
            {confirmingDelete ? (
              <>
                <span className="text-xs text-slate-600">¿Eliminar esta rúbrica?</span>
                <button
                  type="button"
                  onClick={() => deleteRubricMutation.mutate()}
                  disabled={deleteRubricMutation.isPending}
                  className="focus-ring rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                >
                  Sí, eliminar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  className={rowActionBtn}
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
                Eliminar rúbrica
              </button>
            )}
          </div>
          {deleteRubricMutation.isError && <ErrorState error={deleteRubricMutation.error} />}

          {criteria.isLoading && <LoadingState label="Cargando criterios…" />}
          {criteria.error && <ErrorState error={criteria.error} />}
          {criteria.data && criteria.data.length === 0 && (
            <p className="mb-2 text-xs text-slate-500">Esta rúbrica todavía no tiene criterios.</p>
          )}
          {criteria.data && criteria.data.length > 0 && (
            <div className="mb-2 overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-brand-100">
                    <th className={th}>Criterio</th>
                    <th className={th}>Puntaje máximo</th>
                    <th className={th}>Estado</th>
                    <th className={th}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {criteria.data.map((criterion) => (
                    <tr key={criterion.id} className="border-b border-slate-100">
                      <td className={td}>{criterion.name}</td>
                      <td className={td}>{criterion.max_points}</td>
                      <td className={td}>
                        <StatusBadge status={criterion.status} />
                      </td>
                      <td className={td}>
                        <ArchiveActivateButtons
                          status={criterion.status}
                          disabled={criterionStatusMutation.isPending}
                          onArchive={() =>
                            criterionStatusMutation.mutate({ id: criterion.id, action: "archive" })
                          }
                          onActivate={() =>
                            criterionStatusMutation.mutate({ id: criterion.id, action: "activate" })
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-xs text-slate-500">
                Escala total (criterios activos): {totalPoints} puntos.
              </p>
            </div>
          )}

          {remainingPoints === 0 ? (
            <p className="text-xs text-slate-500">
              Esta rúbrica ya alcanzó el máximo de {MAX_RUBRIC_TOTAL_POINTS} puntos entre sus
              criterios activos. Archiva o reduce uno para agregar otro.
            </p>
          ) : (
            <form
              onSubmit={handleSubmit(onSubmitCriterion)}
              className="grid gap-2 sm:grid-cols-3"
              noValidate
            >
            <Field label="Nombre del criterio" error={errors.name?.message}>
              <input className={inputClass} {...register("name")} />
            </Field>
            <Field
              label={`Puntaje máximo (quedan ${remainingPoints} de 100)`}
              error={errors.max_points?.message}
            >
              <input
                type="number"
                step="0.01"
                min="0"
                max={MAX_RUBRIC_TOTAL_POINTS}
                className={inputClass}
                {...register("max_points")}
              />
            </Field>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={isSubmitting || addCriterionMutation.isPending}
                className="focus-ring w-full rounded-md border border-brand-200 px-3 py-1.5 text-xs font-medium text-brand-900 hover:bg-brand-50 disabled:opacity-60"
              >
                + Agregar criterio
              </button>
            </div>
            </form>
          )}
          {addCriterionMutation.isError && <ErrorState error={addCriterionMutation.error} />}
        </div>
      )}
    </div>
  );
}

// --- Materias --------------------------------------------------------------

const subjectSchema = z.object({
  code: z.string().min(1, "Requerido."),
  name: z.string().min(1, "Requerido."),
});
type SubjectForm = z.infer<typeof subjectSchema>;

function SubjectsSection() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery<Subject[]>({
    queryKey: ["subjects"],
    queryFn: async () => (await apiClient.get("/subjects")).data,
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<SubjectForm>({ resolver: zodResolver(subjectSchema) });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["subjects"] });

  const createMutation = useMutation({
    mutationFn: async (values: SubjectForm) => (await apiClient.post("/subjects", values)).data,
    onSuccess: () => {
      invalidate();
      reset();
    },
  });

  const statusMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "archive" | "activate" }) =>
      (await apiClient.post(`/subjects/${id}/${action}`)).data,
    onSuccess: invalidate,
  });

  return (
    <Card title="Materias">
      <p className="mb-3 text-xs text-slate-500">
        Este es el catálogo general del colegio (código y nombre). Para vincular una materia a
        un grado y configurar su rúbrica de evaluación, ve a la pestaña "Grados".
      </p>
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-3 sm:grid-cols-4"
        noValidate
      >
        <Field label="Código (ej. MAT6)" error={errors.code?.message}>
          <input className={inputClass} {...register("code")} />
        </Field>
        <Field label="Nombre (ej. Matemática)" error={errors.name?.message}>
          <input className={inputClass} {...register("name")} />
        </Field>
        <div className="flex items-end sm:col-span-2">
          <button
            type="submit"
            disabled={isSubmitting}
            className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Crear
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {isLoading && <LoadingState label="Cargando materias…" />}
      {error && <ErrorState error={error} />}
      {data && data.length === 0 && (
        <p className="mt-3 text-sm text-slate-500">Sin materias todavía.</p>
      )}
      {data && data.length > 0 && (
        <div className="overflow-x-auto">
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100">
              <th className={th}>Código</th>
              <th className={th}>Nombre</th>
              <th className={th}>Estado</th>
              <th className={th}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {data.map((subject) =>
              editingId === subject.id ? (
                <SubjectEditRow
                  key={subject.id}
                  subject={subject}
                  onCancel={() => setEditingId(null)}
                  onSaved={() => {
                    invalidate();
                    setEditingId(null);
                  }}
                />
              ) : (
                <tr key={subject.id} className="border-b border-slate-100">
                  <td className={td}>{subject.code}</td>
                  <td className={td}>{subject.name}</td>
                  <td className={td}>
                    <StatusBadge status={subject.status} />
                  </td>
                  <td className={`${td} space-x-2`}>
                    <button
                      type="button"
                      onClick={() => setEditingId(subject.id)}
                      title="Editar"
                      aria-label={`Editar ${subject.name}`}
                      className={rowIconBtn}
                    >
                      <PencilIcon />
                    </button>
                    <ArchiveActivateButtons
                      status={subject.status}
                      disabled={statusMutation.isPending}
                      onArchive={() => statusMutation.mutate({ id: subject.id, action: "archive" })}
                      onActivate={() =>
                        statusMutation.mutate({ id: subject.id, action: "activate" })
                      }
                    />
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        </div>
      )}
      {statusMutation.isError && <ErrorState error={statusMutation.error} />}
    </Card>
  );
}

function SubjectEditRow({
  subject,
  onCancel,
  onSaved,
}: {
  subject: Subject;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SubjectForm>({
    resolver: zodResolver(subjectSchema),
    defaultValues: { code: subject.code, name: subject.name },
  });
  const mutation = useMutation({
    mutationFn: async (values: SubjectForm) =>
      (await apiClient.patch(`/subjects/${subject.id}`, values)).data,
    onSuccess: onSaved,
  });

  return (
    <tr className="border-b border-slate-100 bg-brand-50/40">
      <td colSpan={4} className="p-2">
        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="grid gap-2 sm:grid-cols-4"
          noValidate
        >
          <Field label="Código" error={errors.code?.message}>
            <input className={inputClass} {...register("code")} />
          </Field>
          <Field label="Nombre" error={errors.name?.message}>
            <input className={inputClass} {...register("name")} />
          </Field>
          <div className="flex items-end gap-2 sm:col-span-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
            >
              Guardar
            </button>
            <button type="button" onClick={onCancel} className={rowActionBtn}>
              Cancelar
            </button>
          </div>
          {mutation.isError && (
            <div className="sm:col-span-4">
              <ErrorState error={mutation.error} />
            </div>
          )}
        </form>
      </td>
    </tr>
  );
}

// --- Secciones ---------------------------------------------------------

const sectionSchema = z.object({
  academic_year_id: z.string().min(1, "Requerido."),
  grade_level_id: z.string().min(1, "Requerido."),
  name: z.string().min(1, "Requerido."),
});
type SectionForm = z.infer<typeof sectionSchema>;

function useYearsAndGrades() {
  const years = useQuery<AcademicYear[]>({
    queryKey: ["academic-years"],
    queryFn: async () => (await apiClient.get("/academic-years")).data,
  });
  const grades = useQuery<GradeLevel[]>({
    queryKey: ["grade-levels"],
    queryFn: async () => (await apiClient.get("/grade-levels")).data,
  });
  const yearLabel = (id: string) => years.data?.find((y) => y.id === id)?.label ?? id.slice(0, 8);
  const gradeName = (id: string) => grades.data?.find((g) => g.id === id)?.name ?? id.slice(0, 8);
  return { years, grades, yearLabel, gradeName };
}

function SectionsSection() {
  const queryClient = useQueryClient();
  const { years, grades, yearLabel, gradeName } = useYearsAndGrades();
  const { data, isLoading, error } = useQuery<Section[]>({
    queryKey: ["sections"],
    queryFn: async () => (await apiClient.get("/sections")).data,
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<SectionForm>({ resolver: zodResolver(sectionSchema) });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["sections"] });

  const createMutation = useMutation({
    mutationFn: async (values: SectionForm) => (await apiClient.post("/sections", values)).data,
    onSuccess: () => {
      invalidate();
      reset();
    },
  });

  const statusMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "archive" | "activate" }) =>
      (await apiClient.post(`/sections/${id}/${action}`)).data,
    onSuccess: invalidate,
  });

  const canCreate = (years.data?.length ?? 0) > 0 && (grades.data?.length ?? 0) > 0;

  return (
    <Card title="Secciones">
      {!canCreate && (
        <p className="mb-3 text-xs text-slate-500">
          Crea al menos un año académico y un grado antes de agregar secciones.
        </p>
      )}
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-3 sm:grid-cols-4"
        noValidate
      >
        <Field label="Año académico" error={errors.academic_year_id?.message}>
          <select className={inputClass} {...register("academic_year_id")}>
            <option value="">Selecciona…</option>
            {years.data?.map((year) => (
              <option key={year.id} value={year.id}>
                {year.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Grado" error={errors.grade_level_id?.message}>
          <select className={inputClass} {...register("grade_level_id")}>
            <option value="">Selecciona…</option>
            {grades.data?.map((grade) => (
              <option key={grade.id} value={grade.id}>
                {grade.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Nombre (ej. A)" error={errors.name?.message}>
          <input className={inputClass} {...register("name")} />
        </Field>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={isSubmitting || !canCreate}
            className="focus-ring w-full rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Crear
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {isLoading && <LoadingState label="Cargando secciones…" />}
      {error && <ErrorState error={error} />}
      {data && data.length === 0 && (
        <p className="mt-3 text-sm text-slate-500">Sin secciones todavía.</p>
      )}
      {data && data.length > 0 && (
        <div className="overflow-x-auto">
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100">
              <th className={th}>Año</th>
              <th className={th}>Grado</th>
              <th className={th}>Nombre</th>
              <th className={th}>Estado</th>
              <th className={th}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {data.map((section) =>
              editingId === section.id ? (
                <SectionEditRow
                  key={section.id}
                  section={section}
                  years={years.data ?? []}
                  grades={grades.data ?? []}
                  onCancel={() => setEditingId(null)}
                  onSaved={() => {
                    invalidate();
                    setEditingId(null);
                  }}
                />
              ) : (
                <tr key={section.id} className="border-b border-slate-100">
                  <td className={td}>{yearLabel(section.academic_year_id)}</td>
                  <td className={td}>{gradeName(section.grade_level_id)}</td>
                  <td className={td}>{section.name}</td>
                  <td className={td}>
                    <StatusBadge status={section.status} />
                  </td>
                  <td className={`${td} space-x-2`}>
                    <button
                      type="button"
                      onClick={() => setEditingId(section.id)}
                      title="Editar"
                      aria-label={`Editar ${section.name}`}
                      className={rowIconBtn}
                    >
                      <PencilIcon />
                    </button>
                    <ArchiveActivateButtons
                      status={section.status}
                      disabled={statusMutation.isPending}
                      onArchive={() => statusMutation.mutate({ id: section.id, action: "archive" })}
                      onActivate={() =>
                        statusMutation.mutate({ id: section.id, action: "activate" })
                      }
                    />
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        </div>
      )}
      {statusMutation.isError && <ErrorState error={statusMutation.error} />}
    </Card>
  );
}

function SectionEditRow({
  section,
  years,
  grades,
  onCancel,
  onSaved,
}: {
  section: Section;
  years: AcademicYear[];
  grades: GradeLevel[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SectionForm>({
    resolver: zodResolver(sectionSchema),
    defaultValues: {
      academic_year_id: section.academic_year_id,
      grade_level_id: section.grade_level_id,
      name: section.name,
    },
  });
  const mutation = useMutation({
    mutationFn: async (values: SectionForm) =>
      (await apiClient.patch(`/sections/${section.id}`, values)).data,
    onSuccess: onSaved,
  });

  return (
    <tr className="border-b border-slate-100 bg-brand-50/40">
      <td colSpan={5} className="p-2">
        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="grid gap-2 sm:grid-cols-4"
          noValidate
        >
          <Field label="Año académico" error={errors.academic_year_id?.message}>
            <select className={inputClass} {...register("academic_year_id")}>
              {years.map((year) => (
                <option key={year.id} value={year.id}>
                  {year.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Grado" error={errors.grade_level_id?.message}>
            <select className={inputClass} {...register("grade_level_id")}>
              {grades.map((grade) => (
                <option key={grade.id} value={grade.id}>
                  {grade.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Nombre" error={errors.name?.message}>
            <input className={inputClass} {...register("name")} />
          </Field>
          <div className="flex items-end gap-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
            >
              Guardar
            </button>
            <button type="button" onClick={onCancel} className={rowActionBtn}>
              Cancelar
            </button>
          </div>
          {mutation.isError && (
            <div className="sm:col-span-4">
              <ErrorState error={mutation.error} />
            </div>
          )}
        </form>
      </td>
    </tr>
  );
}

// --- Cursos --------------------------------------------------------------
// Solo quien administra la estructura académica (school_admin/coordinator, ver
// `academics:manage` en AcademicsAdminPage) llega a esta sección: crea, edita y
// archiva cursos (baja lógica en el backend, reversible con "Reactivar"), y debe
// asignar un docente encargado antes de que EnrollmentsSection permita matricular
// alumnos en ese curso. Un curso archivado sigue siendo accesible por su ID
// (historial de tareas/entregas), solo desaparece de este listado.

const COURSE_MODALITY_LABELS: Record<CourseModality, string> = {
  virtual: "Virtual",
  presencial: "Presencial",
  mixto: "Mixto",
};
const COURSE_MODALITY_OPTIONS = Object.keys(COURSE_MODALITY_LABELS) as CourseModality[];
const WEEKDAY_LABELS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

const courseSchema = z
  .object({
    academic_year_id: z.string().min(1, "Requerido."),
    section_id: z.string().min(1, "Requerido."),
    subject_grade_level_id: z.string().min(1, "Requerido."),
    starts_on: z.string().min(1, "Requerido."),
    ends_on: z.string().min(1, "Requerido."),
    modality: z.enum(["virtual", "presencial", "mixto"]),
  })
  .refine((v) => v.ends_on > v.starts_on, {
    message: "Debe ser posterior a la fecha de inicio.",
    path: ["ends_on"],
  });
type CourseForm = z.infer<typeof courseSchema>;

const courseEditSchema = z
  .object({
    starts_on: z.string().min(1, "Requerido."),
    ends_on: z.string().min(1, "Requerido."),
    modality: z.enum(["virtual", "presencial", "mixto"]),
  })
  .refine((v) => v.ends_on > v.starts_on, {
    message: "Debe ser posterior a la fecha de inicio.",
    path: ["ends_on"],
  });
type CourseEditForm = z.infer<typeof courseEditSchema>;

function useCoursesQueryData() {
  const { years, grades, yearLabel } = useYearsAndGrades();
  const sections = useQuery<Section[]>({
    queryKey: ["sections"],
    queryFn: async () => (await apiClient.get("/sections")).data,
  });
  const subjects = useQuery<Subject[]>({
    queryKey: ["subjects"],
    queryFn: async () => (await apiClient.get("/subjects")).data,
  });
  const subjectGradeLevels = useQuery<SubjectGradeLevel[]>({
    queryKey: ["subject-grade-levels"],
    queryFn: async () => (await apiClient.get("/subject-grade-levels")).data,
  });
  const teachers = useQuery<Teacher[]>({
    queryKey: ["teachers"],
    queryFn: async () => (await apiClient.get("/teachers")).data,
  });

  // "Matemática (Primero, 2026)": combina materia + grado + año para que se
  // distinga a simple vista de qué materia-grado se trata, ya que una misma
  // materia de catálogo puede tener varias filas (una por grado/año) con
  // rúbricas distintas (ver pestaña "Materias por grado").
  const subjectGradeLevelLabel = (id: string) => {
    const row = subjectGradeLevels.data?.find((s) => s.id === id);
    if (!row) return id.slice(0, 8);
    const subjectLabel = subjects.data?.find((s) => s.id === row.subject_id)?.name ?? "";
    const gradeLabel = grades.data?.find((g) => g.id === row.grade_level_id)?.name ?? "";
    return `${subjectLabel} (${gradeLabel}, ${yearLabel(row.academic_year_id)})`;
  };
  const sectionLabel = (id: string) => {
    const section = sections.data?.find((s) => s.id === id);
    if (!section) return id.slice(0, 8);
    const grade = grades.data?.find((g) => g.id === section.grade_level_id)?.name ?? "";
    return `${grade} "${section.name}"`.trim();
  };
  const teacherName = (id: string) =>
    teachers.data?.find((t) => t.id === id)?.display_name ?? id.slice(0, 8);

  return {
    years,
    sections,
    grades,
    subjectGradeLevels,
    teachers,
    yearLabel,
    subjectGradeLevelLabel,
    sectionLabel,
    teacherName,
  };
}

function CoursesSection() {
  const queryClient = useQueryClient();
  const {
    years,
    sections,
    subjectGradeLevels,
    teachers,
    yearLabel,
    subjectGradeLevelLabel,
    sectionLabel,
    teacherName,
  } = useCoursesQueryData();
  const { data, isLoading, error } = useQuery<Course[]>({
    queryKey: ["courses"],
    queryFn: async () => (await apiClient.get("/courses")).data,
  });
  const yearView = useCourseYears(data ?? [], years.data, years.isSuccess);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isSubmitting },
  } = useForm<CourseForm>({
    resolver: zodResolver(courseSchema),
    defaultValues: { modality: "virtual" },
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["courses"] });

  const createMutation = useMutation({
    mutationFn: async (values: CourseForm) => (await apiClient.post("/courses", values)).data,
    onSuccess: () => {
      invalidate();
      reset();
    },
  });

  const canCreate =
    (years.data?.length ?? 0) > 0 &&
    (sections.data?.length ?? 0) > 0 &&
    (subjectGradeLevels.data?.length ?? 0) > 0;

  return (
    <Card title="Cursos">
      {!canCreate && (
        <p className="mb-3 text-xs text-slate-500">
          Crea al menos un año académico, una sección y vincula una materia a un grado (pestaña
          "Materias por grado") antes de agregar cursos.
        </p>
      )}
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-3 sm:grid-cols-3"
        noValidate
      >
        <Field label="Año académico" error={errors.academic_year_id?.message}>
          <select className={inputClass} {...register("academic_year_id")}>
            <option value="">Selecciona…</option>
            {years.data?.map((year) => (
              <option key={year.id} value={year.id}>
                {year.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Sección" error={errors.section_id?.message}>
          <select className={inputClass} {...register("section_id")}>
            <option value="">Selecciona…</option>
            {sections.data?.map((section) => (
              <option key={section.id} value={section.id}>
                {sectionLabel(section.id)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Materia-grado" error={errors.subject_grade_level_id?.message}>
          <select className={inputClass} {...register("subject_grade_level_id")}>
            <option value="">Selecciona…</option>
            {subjectGradeLevels.data?.map((row) => (
              <option key={row.id} value={row.id}>
                {subjectGradeLevelLabel(row.id)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Fecha de inicio" error={errors.starts_on?.message}>
          <Controller
            control={control}
            name="starts_on"
            render={({ field }) => (
              <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
            )}
          />
        </Field>
        <Field label="Fecha de fin" error={errors.ends_on?.message}>
          <Controller
            control={control}
            name="ends_on"
            render={({ field }) => (
              <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
            )}
          />
        </Field>
        <Field label="Modalidad" error={errors.modality?.message}>
          <select className={inputClass} {...register("modality")}>
            {COURSE_MODALITY_OPTIONS.map((modality) => (
              <option key={modality} value={modality}>
                {COURSE_MODALITY_LABELS[modality]}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={isSubmitting || !canCreate}
            className="focus-ring w-full rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Crear
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {isLoading && <LoadingState label="Cargando cursos…" />}
      {error && <ErrorState error={error} />}
      {data && years.data && (
        <div className="mt-5"><CourseYearControls state={yearView} /></div>
      )}
      {data && yearView.count === 0 && (
        <p className="mt-3 text-sm text-slate-500">
          {yearView.yearId ? "No hay cursos en este año académico." : "Sin cursos todavía."}
        </p>
      )}
      {yearView.count > 0 && (
        <div className="overflow-x-auto">
          <table className="mt-3 w-full border-collapse">
            <thead>
              <tr className="border-b border-brand-100">
                <th className={th}>Materia</th>
                <th className={th}>Sección</th>
                <th className={th}>Año</th>
                <th className={th}>Docente</th>
                <th className={th}>Modalidad</th>
                <th className={th}>Inicio</th>
                <th className={th}>Fin</th>
                <th className={th}>Estado</th>
                <th className={th}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {yearView.groups.map((group) => (
                <Fragment key={group.id}>
                  {group.label && (
                    <tr className="bg-brand-50">
                      <th colSpan={9} className="px-3 py-2 text-left text-sm font-semibold text-brand-900">
                        {group.label} · {group.courses.length}
                      </th>
                    </tr>
                  )}
                  {group.courses.map((course) => (
                    <CourseRows
                      key={course.id}
                      course={course}
                      teachers={teachers.data ?? []}
                      subjectGradeLevelLabel={subjectGradeLevelLabel}
                      sectionLabel={sectionLabel}
                      yearLabel={yearLabel}
                      teacherName={teacherName}
                      expanded={expandedId === course.id}
                      onToggleExpanded={() =>
                        setExpandedId((id) => (id === course.id ? null : course.id))
                      }
                    />
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function CourseRows({
  course,
  teachers,
  subjectGradeLevelLabel,
  sectionLabel,
  yearLabel,
  teacherName,
  expanded,
  onToggleExpanded,
}: {
  course: Course;
  teachers: Teacher[];
  subjectGradeLevelLabel: (id: string) => string;
  sectionLabel: (id: string) => string;
  yearLabel: (id: string) => string;
  teacherName: (id: string) => string;
  expanded: boolean;
  onToggleExpanded: () => void;
}) {
  const queryClient = useQueryClient();
  const [teacherToAssign, setTeacherToAssign] = useState("");

  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
  } = useForm<CourseEditForm>({
    resolver: zodResolver(courseEditSchema),
    defaultValues: {
      starts_on: course.starts_on,
      ends_on: course.ends_on,
      modality: course.modality,
    },
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["courses"] });

  const updateMutation = useMutation({
    mutationFn: async (values: CourseEditForm) =>
      (await apiClient.patch(`/courses/${course.id}`, values)).data,
    onSuccess: invalidate,
  });

  const statusMutation = useMutation({
    mutationFn: async (action: "archive" | "activate") =>
      (await apiClient.post(`/courses/${course.id}/${action}`)).data,
    onSuccess: invalidate,
  });

  const assignTeacherMutation = useMutation({
    mutationFn: async (teacherId: string) =>
      (await apiClient.post(`/courses/${course.id}/teachers`, { teacher_user_id: teacherId })).data,
    onSuccess: () => {
      invalidate();
      setTeacherToAssign("");
    },
  });

  const availableTeachers = teachers.filter((t) => !course.teacher_user_ids.includes(t.id));

  return (
    <>
      <tr className="border-b border-slate-100">
        <td className={td}>{subjectGradeLevelLabel(course.subject_grade_level_id)}</td>
        <td className={td}>{sectionLabel(course.section_id)}</td>
        <td className={td}>{yearLabel(course.academic_year_id)}</td>
        <td className={td}>
          {course.teacher_user_ids.length > 0 ? (
            course.teacher_user_ids.map(teacherName).join(", ")
          ) : (
            <span className="text-amber-700">Sin asignar</span>
          )}
        </td>
        <td className={td}>{COURSE_MODALITY_LABELS[course.modality]}</td>
        <td className={td}>{formatDateOnly(course.starts_on)}</td>
        <td className={td}>{formatDateOnly(course.ends_on)}</td>
        <td className={td}>
          <StatusBadge status={course.status} />
        </td>
        <td className={`${td} space-x-2 whitespace-nowrap`}>
          <Link to={`/courses/${course.id}?tab=mensajes`} className={rowActionBtn}>
            Mensajes del grupo
          </Link>
          <button type="button" onClick={onToggleExpanded} className={rowActionBtn}>
            {expanded ? "Cerrar" : "Gestionar"}
          </button>
          <ArchiveActivateButtons
            status={course.status}
            disabled={statusMutation.isPending}
            onArchive={() => statusMutation.mutate("archive")}
            onActivate={() => statusMutation.mutate("activate")}
          />
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-slate-100 bg-brand-50/40">
          <td colSpan={9} className="space-y-3 p-3">
            <form
              onSubmit={handleSubmit((values) => updateMutation.mutate(values))}
              className="grid gap-2 sm:grid-cols-3"
              noValidate
            >
              <Field label="Fecha de inicio" error={errors.starts_on?.message}>
                <Controller
                  control={control}
                  name="starts_on"
                  render={({ field }) => (
                    <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
                  )}
                />
              </Field>
              <Field label="Fecha de fin" error={errors.ends_on?.message}>
                <Controller
                  control={control}
                  name="ends_on"
                  render={({ field }) => (
                    <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
                  )}
                />
              </Field>
              <Field label="Modalidad" error={errors.modality?.message}>
                <select className={inputClass} {...register("modality")}>
                  {COURSE_MODALITY_OPTIONS.map((modality) => (
                    <option key={modality} value={modality}>
                      {COURSE_MODALITY_LABELS[modality]}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="focus-ring w-full rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
                >
                  Guardar
                </button>
              </div>
              {updateMutation.isError && (
                <div className="sm:col-span-3">
                  <ErrorState error={updateMutation.error} />
                </div>
              )}
            </form>

            {course.modality !== "virtual" && (
              <CourseScheduleEditor courseId={course.id} modality={course.modality} />
            )}

            <div className="border-t border-brand-100 pt-2">
              <p className="mb-1 text-xs font-medium text-brand-700">
                Asignar / cambiar docente encargado
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className={inputClass + " max-w-xs"}
                  value={teacherToAssign}
                  onChange={(e) => setTeacherToAssign(e.target.value)}
                >
                  <option value="">Selecciona un docente…</option>
                  {availableTeachers.map((teacher) => (
                    <option key={teacher.id} value={teacher.id}>
                      {teacher.display_name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!teacherToAssign || assignTeacherMutation.isPending}
                  onClick={() => assignTeacherMutation.mutate(teacherToAssign)}
                  className={`${rowActionBtn} disabled:opacity-60`}
                >
                  Asignar
                </button>
              </div>
              {assignTeacherMutation.isError && <ErrorState error={assignTeacherMutation.error} />}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

// Horario de clases presencial (sección nueva: modalidad y horario): solo
// aplica a cursos "presencial"/"mixto" (el formulario ni se muestra si la
// modalidad es "virtual", ver CourseRows). El backend expande estas franjas
// recurrentes en el calendario del alumno (CourseDetailPage.tsx), no se
// materializan como CourseCalendarEvent individuales.

type ScheduleSlotDraft = {
  weekday: number;
  start_time: string;
  end_time: string;
  location: string;
};

function CourseScheduleEditor({
  courseId,
  modality,
}: {
  courseId: string;
  modality: CourseModality;
}) {
  const { data, isLoading, error } = useQuery<CourseScheduleSlot[]>({
    queryKey: ["courses", courseId, "schedule"],
    queryFn: async () => (await apiClient.get(`/courses/${courseId}/schedule`)).data,
  });

  return (
    <div className="border-t border-brand-100 pt-2">
      <p className="mb-1 text-xs font-medium text-brand-700">
        Horario de clases {modality === "mixto" && "(franjas presenciales)"}
      </p>
      {isLoading && <LoadingState label="Cargando horario…" />}
      {error && <ErrorState error={error} />}
      {data && <CourseScheduleForm courseId={courseId} initialSlots={data} />}
    </div>
  );
}

function CourseScheduleForm({
  courseId,
  initialSlots,
}: {
  courseId: string;
  initialSlots: CourseScheduleSlot[];
}) {
  const queryClient = useQueryClient();
  const [slots, setSlots] = useState<ScheduleSlotDraft[]>(() =>
    initialSlots.map((slot) => ({
      weekday: slot.weekday,
      start_time: formatTimeOnly(slot.start_time),
      end_time: formatTimeOnly(slot.end_time),
      location: slot.location ?? "",
    })),
  );

  const saveMutation = useMutation({
    mutationFn: async () =>
      (
        await apiClient.put(`/courses/${courseId}/schedule`, {
          slots: slots.map((slot) => ({
            weekday: slot.weekday,
            start_time: slot.start_time,
            end_time: slot.end_time,
            location: slot.location.trim() || null,
          })),
        })
      ).data,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["courses", courseId, "schedule"] }),
  });

  function addSlot() {
    setSlots((prev) => [...prev, { weekday: 0, start_time: "07:00", end_time: "08:00", location: "" }]);
  }
  function removeSlot(index: number) {
    setSlots((prev) => prev.filter((_, i) => i !== index));
  }
  function updateSlot(index: number, patch: Partial<ScheduleSlotDraft>) {
    setSlots((prev) => prev.map((slot, i) => (i === index ? { ...slot, ...patch } : slot)));
  }

  return (
    <div>
      {slots.length === 0 && <p className="mb-2 text-xs text-slate-500">Sin franjas todavía.</p>}
      <div className="space-y-2">
        {slots.map((slot, index) => (
          <div key={index} className="flex flex-wrap items-end gap-2">
            <Field label="Día">
              <select
                className={inputClass}
                value={slot.weekday}
                onChange={(e) => updateSlot(index, { weekday: Number(e.target.value) })}
              >
                {WEEKDAY_LABELS.map((label, day) => (
                  <option key={label} value={day}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Inicio">
              <input
                type="time"
                className={inputClass}
                value={slot.start_time}
                onChange={(e) => updateSlot(index, { start_time: e.target.value })}
              />
            </Field>
            <Field label="Fin">
              <input
                type="time"
                className={inputClass}
                value={slot.end_time}
                onChange={(e) => updateSlot(index, { end_time: e.target.value })}
              />
            </Field>
            <Field label="Aula / lugar (opcional)">
              <input
                className={inputClass}
                value={slot.location}
                onChange={(e) => updateSlot(index, { location: e.target.value })}
              />
            </Field>
            <button type="button" onClick={() => removeSlot(index)} className={rowActionBtn}>
              Quitar
            </button>
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button type="button" onClick={addSlot} className={rowActionBtn}>
          Agregar franja
        </button>
        <button
          type="button"
          disabled={saveMutation.isPending}
          onClick={() => saveMutation.mutate()}
          className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
        >
          Guardar horario
        </button>
      </div>
      {saveMutation.isError && <ErrorState error={saveMutation.error} />}
    </div>
  );
}

// --- Inscripciones -------------------------------------------------------

const enrollmentSchema = z.object({
  student_id: z.string().min(1, "Requerido."),
  academic_year_id: z.string().min(1, "Requerido."),
  section_id: z.string().min(1, "Requerido."),
  starts_on: z.string().min(1, "Requerido."),
});
type EnrollmentForm = z.infer<typeof enrollmentSchema>;

function EnrollmentsSection() {
  const queryClient = useQueryClient();
  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>([]);
  const { years, yearLabel, gradeName } = useYearsAndGrades();

  const students = useQuery<StudentProfile[]>({
    queryKey: ["students"],
    queryFn: async () => (await apiClient.get("/students")).data,
  });
  const sections = useQuery<Section[]>({
    queryKey: ["sections"],
    queryFn: async () => (await apiClient.get("/sections")).data,
  });
  const courses = useQuery<Course[]>({
    queryKey: ["courses"],
    queryFn: async () => (await apiClient.get("/courses")).data,
  });

  const {
    register,
    handleSubmit,
    reset,
    watch,
    control,
    formState: { errors, isSubmitting },
  } = useForm<EnrollmentForm>({ resolver: zodResolver(enrollmentSchema) });

  const selectedSectionId = watch("section_id");
  const selectedStudentId = watch("student_id");
  const coursesInSection = courses.data?.filter((c) => c.section_id === selectedSectionId) ?? [];

  const studentEnrollments = useQuery<EnrollmentRecord[]>({
    queryKey: ["students", selectedStudentId, "enrollments"],
    queryFn: async () => (await apiClient.get(`/students/${selectedStudentId}/enrollments`)).data,
    enabled: Boolean(selectedStudentId),
  });

  const createMutation = useMutation({
    mutationFn: async (values: EnrollmentForm) =>
      (
        await apiClient.post("/enrollments", {
          ...values,
          course_ids: selectedCourseIds,
        })
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["students", selectedStudentId, "enrollments"] });
      reset();
      setSelectedCourseIds([]);
    },
  });

  function toggleCourse(courseId: string) {
    setSelectedCourseIds((ids) =>
      ids.includes(courseId) ? ids.filter((id) => id !== courseId) : [...ids, courseId],
    );
  }

  const studentLabel = (student: StudentProfile) =>
    student.display_name
      ? `${student.display_name} (${student.student_number})`
      : student.student_number;
  const sectionLabel = (id: string) => {
    const section = sections.data?.find((s) => s.id === id);
    if (!section) return id.slice(0, 8);
    return `${gradeName(section.grade_level_id)} "${section.name}"`.trim();
  };

  const canCreate =
    (students.data?.length ?? 0) > 0 &&
    (years.data?.length ?? 0) > 0 &&
    (sections.data?.length ?? 0) > 0;

  const selectedStudent = students.data?.find((s) => s.id === selectedStudentId);

  return (
    <Card title="Inscripciones">
      {!canCreate && (
        <p className="mb-3 text-xs text-slate-500">
          Crea al menos un alumno (en Administración &gt; Alumnos), un año académico y una sección
          antes de matricular.
        </p>
      )}
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-3 sm:grid-cols-4"
        noValidate
      >
        <Field label="Alumno" error={errors.student_id?.message}>
          <select className={inputClass} {...register("student_id")}>
            <option value="">Selecciona…</option>
            {students.data?.map((student) => (
              <option key={student.id} value={student.id}>
                {studentLabel(student)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Año académico" error={errors.academic_year_id?.message}>
          <select className={inputClass} {...register("academic_year_id")}>
            <option value="">Selecciona…</option>
            {years.data?.map((year) => (
              <option key={year.id} value={year.id}>
                {year.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Sección" error={errors.section_id?.message}>
          <select className={inputClass} {...register("section_id")}>
            <option value="">Selecciona…</option>
            {sections.data?.map((section) => (
              <option key={section.id} value={section.id}>
                {sectionLabel(section.id)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Fecha de inicio" error={errors.starts_on?.message}>
          <Controller
            control={control}
            name="starts_on"
            render={({ field }) => (
              <DatePicker value={field.value ?? ""} onChange={field.onChange} onBlur={field.onBlur} className={inputClass} />
            )}
          />
        </Field>

        {selectedSectionId && (
          <div className="sm:col-span-4">
            <p className="mb-1 text-xs font-medium text-slate-600">
              Cursos de esa sección en los que también matricular (opcional)
            </p>
            {coursesInSection.length === 0 ? (
              <p className="text-xs text-slate-500">Esa sección todavía no tiene cursos.</p>
            ) : (
              <div className="flex flex-wrap gap-3">
                {coursesInSection.map((course) => {
                  const hasTeacher = course.teacher_user_ids.length > 0;
                  return (
                    <label
                      key={course.id}
                      className={`flex items-center gap-1.5 text-xs ${
                        hasTeacher ? "text-slate-700" : "cursor-not-allowed text-slate-400"
                      }`}
                      title={
                        hasTeacher
                          ? undefined
                          : "Asigna un docente encargado a este curso antes de matricular alumnos."
                      }
                    >
                      <input
                        type="checkbox"
                        disabled={!hasTeacher}
                        checked={selectedCourseIds.includes(course.id)}
                        onChange={() => toggleCourse(course.id)}
                      />
                      Curso {course.id.slice(0, 8)}
                      {!hasTeacher && " (sin docente)"}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="flex items-end">
          <button
            type="submit"
            disabled={isSubmitting || !canCreate}
            className="focus-ring w-full rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Matricular
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {selectedStudentId && selectedStudent && (
        <div className="mt-4 border-t border-brand-100 pt-3">
          <p className="mb-1 text-xs font-medium text-brand-700">
            Matrículas actuales de {studentLabel(selectedStudent)}
          </p>
          {studentEnrollments.isLoading && <LoadingState label="Cargando matrículas…" />}
          {studentEnrollments.error && <ErrorState error={studentEnrollments.error} />}
          {studentEnrollments.data && studentEnrollments.data.length === 0 && (
            <p className="text-xs text-slate-500">Sin matrículas todavía.</p>
          )}
          {studentEnrollments.data && studentEnrollments.data.length > 0 && (
            <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-brand-100">
                  <th className={th}>Sección</th>
                  <th className={th}>Año</th>
                  <th className={th}>Inicio</th>
                  <th className={th}>Estado</th>
                </tr>
              </thead>
              <tbody>
                {studentEnrollments.data.map((enrollment) => (
                  <tr key={enrollment.id} className="border-b border-slate-100">
                    <td className={td}>{sectionLabel(enrollment.section_id)}</td>
                    <td className={td}>{yearLabel(enrollment.academic_year_id)}</td>
                    <td className={td}>{formatDateOnly(enrollment.starts_on)}</td>
                    <td className={td}>
                      <StatusBadge status={enrollment.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
