import { BulkEnrollmentSection } from "../components/BulkEnrollmentSection";
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { CourseYearControls, useCourseYears } from "../components/CourseYearControls";
import { apiClient } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
import { useSchoolPermissions } from "../lib/useSchoolPermissions";
import { formatDateOnly, formatTimeOnly } from "../lib/dates";
import type {
  AcademicYear,
  Course,
  CourseModality,
  CourseScheduleSlot,
  EnrollmentRecord,
  GradeLevel,
  GradingPeriod,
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
import { GradingPeriodCreateDialog } from "../components/GradingPeriodCreateDialog";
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
  | "enrollments"
  | "enrollment-batch";

// Agrupadas en el orden en que se configura un año: primero la estructura,
// después los cursos y la matrícula.
const TAB_GROUPS: { label: string; tabs: { key: TabKey; label: string }[] }[] = [
  {
    label: "Estructura",
    tabs: [
      { key: "years", label: "Años académicos" },
      { key: "periods", label: "Períodos" },
      { key: "grades", label: "Grados" },
      { key: "subjects", label: "Materias" },
      { key: "sections", label: "Secciones" },
    ],
  },
  {
    label: "Cursos y matrícula",
    tabs: [
      { key: "courses", label: "Cursos" },
      { key: "enrollments", label: "Inscripciones" },
      { key: "enrollment-batch", label: "Matrícula masiva y cierre" },
    ],
  },
];
const TABS = TAB_GROUPS.flatMap((group) => group.tabs);

function useAcademicYears(enabled = true) {
  const { activeSchoolId, me } = useAuth();
  return useQuery<AcademicYear[]>({
    queryKey: ["academic-years", activeSchoolId, me?.id],
    queryFn: async ({ signal }) => (await apiClient.get("/academic-years", {
      signal, params: { school_id: activeSchoolId },
    })).data,
    enabled: enabled && Boolean(activeSchoolId && me),
  });
}

function inAcademicYear<T extends { academic_year_id: string }>(rows: T[] | undefined, yearId: string) {
  return yearId ? rows?.filter((row) => row.academic_year_id === yearId) : rows;
}

function yearOptions(years: AcademicYear[] | undefined, yearId: string) {
  return yearId ? years?.filter((year) => year.id === yearId) : years;
}

export function AcademicsAdminPage() {
  const { activeSchoolId } = useAuth();
  const { data: permissions, isLoading, error } = useSchoolPermissions();
  const canManage = permissions?.permissions.includes("academics:manage") ?? false;
  const years = useAcademicYears(canManage);
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = (searchParams.get("tab") as TabKey | null) ?? "years";
  const requestedYear = searchParams.get("anio") ?? "";
  const yearId = years.data?.some((year) => year.id === requestedYear) ? requestedYear : "";

  function setOption(name: string, value: string) {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(name, value);
      else next.delete(name);
      return next;
    });
  }

  if (isLoading) return <LoadingState label="Cargando…" />;
  if (error) return <ErrorState error={error} />;
  if (!canManage) {
    return (
      <ForbiddenState message="Solo administración escolar o coordinación pueden gestionar la estructura académica." />
    );
  }

  const activeIndex = Math.max(0, TABS.findIndex((t) => t.key === tab));
  const selectedYear = years.data?.find((year) => year.id === yearId);

  function focusTab(index: number) {
    const next = TABS[(index + TABS.length) % TABS.length];
    setOption("tab", next.key);
    requestAnimationFrame(() => document.getElementById(`academics-tab-${next.key}`)?.focus());
  }

  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs items={[{ label: "Administración", to: "/admin" }, { label: "Academia" }]} />
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <h1 className="font-display text-2xl font-bold text-brand-900">Academia</h1>
            <p className="mt-1 text-sm text-brand-700">
              Estructura académica del colegio: años, períodos, grados, materias, secciones, cursos y matrícula.
              Las rúbricas de cada materia se configuran por grado, en la pestaña «Grados».
            </p>
          </div>
          <div className="lg:w-72 lg:shrink-0">
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-brand-900">Año académico de trabajo</span>
              <select className={inputClass} value={yearId} disabled={years.isLoading || years.isError}
                onChange={(event) => setOption("anio", event.target.value)}>
                <option value="">Todos los años</option>
                {[...(years.data ?? [])].sort((a, b) => b.starts_on.localeCompare(a.starts_on)).map((year) => (
                  <option key={year.id} value={year.id}>
                    {year.label}{year.status === "archived" ? " (archivado)" : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        {years.isError && <div className="mt-3"><ErrorState error={years.error} /></div>}
      </div>

      <nav aria-label="Secciones de Academia" className="-mx-1 overflow-x-auto px-1 pb-1">
        <div role="tablist" aria-label="Academia" className="flex min-w-max items-stretch gap-3 rounded-2xl border border-brand-100 bg-white p-1.5 shadow-sm"
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") { event.preventDefault(); focusTab(activeIndex + 1); }
            if (event.key === "ArrowLeft") { event.preventDefault(); focusTab(activeIndex - 1); }
            if (event.key === "Home") { event.preventDefault(); focusTab(0); }
            if (event.key === "End") { event.preventDefault(); focusTab(TABS.length - 1); }
          }}>
          {TAB_GROUPS.map((group, groupIndex) => (
            <div key={group.label} role="presentation" className={`flex items-center gap-1 ${groupIndex > 0 ? "border-l border-brand-100 pl-3" : ""}`}>
              <span aria-hidden="true" className="hidden px-2 text-[11px] font-semibold uppercase tracking-wide text-brand-500 xl:inline">
                {group.label}
              </span>
              {group.tabs.map((t) => (
                <button
                  key={t.key}
                  id={`academics-tab-${t.key}`}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  aria-controls="academics-tabpanel"
                  tabIndex={tab === t.key ? 0 : -1}
                  onClick={() => setOption("tab", t.key)}
                  className={`focus-ring inline-flex min-h-10 items-center whitespace-nowrap rounded-xl px-3.5 text-sm font-medium motion-safe:transition-colors ${
                    tab === t.key ? "bg-brand-800 text-white shadow-sm" : "text-brand-700 hover:bg-brand-50 hover:text-brand-900"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      </nav>

      {selectedYear && (
        <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-brand-700">
          Mostrando solo datos de
          <span className="inline-flex items-center gap-1 rounded-full bg-brand-100 py-0.5 pl-3 pr-1 font-medium text-brand-900">
            {selectedYear.label}
            <button type="button" aria-label="Ver todos los años" onClick={() => setOption("anio", "")}
              className="focus-ring grid size-6 place-items-center rounded-full hover:bg-brand-200">
              <CloseIcon className="size-3.5" />
            </button>
          </span>
        </p>
      )}

      <div id="academics-tabpanel" role="tabpanel" aria-labelledby={`academics-tab-${TABS[activeIndex].key}`}>
      <Fragment key={`${activeSchoolId}:${yearId}`}>
        {tab === "years" && <AcademicYearsSection yearId={yearId} />}
        {tab === "periods" && <GradingPeriodsSection yearId={yearId} />}
        {tab === "grades" && <GradeLevelsSection yearId={yearId} />}
        {tab === "subjects" && <SubjectsSection />}
        {tab === "sections" && <SectionsSection yearId={yearId} />}
        {tab === "courses" && <CoursesSection yearId={yearId} />}
        {tab === "enrollments" && <EnrollmentsSection yearId={yearId} />}
        {tab === "enrollment-batch" && (
          <BulkEnrollmentSection canEnroll={permissions?.permissions.includes("enrollment:manage") ?? false} yearId={yearId} />
        )}
      </Fragment>
      </div>
    </div>
  );
}

function Card({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="rounded-2xl border border-brand-100 bg-white shadow-sm">
      <header className="border-b border-brand-100 px-4 py-3 sm:px-5">
        <h2 id={headingId} className="font-display text-lg font-semibold text-brand-900">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-brand-700">{description}</p>}
      </header>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <p className="mt-4 rounded-xl border border-dashed border-brand-200 px-4 py-6 text-center text-sm text-brand-700">
      {children}
    </p>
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
      <label className="mb-1.5 block text-sm font-medium text-brand-900">{label}</label>
      {children}
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}

const inputClass =
  "focus-ring block min-h-10 w-full rounded-lg border border-brand-200 bg-white px-3 py-2 text-sm text-brand-900 shadow-xs hover:border-brand-300 disabled:bg-brand-50 aria-invalid:border-red-400";
const th = "bg-brand-50 px-3 py-2.5 text-left text-xs font-semibold text-brand-900";
const td = "px-3 py-2.5 text-sm text-brand-800";
const rowActionBtn =
  "focus-ring inline-flex min-h-9 items-center justify-center gap-1.5 rounded-full border border-brand-200 bg-white px-3 text-sm font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50";
const rowIconBtn = rowActionBtn;
const primaryBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-brand-800 px-4 text-sm font-semibold text-white shadow-sm hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-50";
const dangerBtn =
  "focus-ring inline-flex min-h-9 items-center justify-center rounded-full bg-red-600 px-3 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60";
const dangerGhostBtn =
  "focus-ring inline-flex min-h-9 items-center justify-center rounded-full px-3 text-sm font-medium text-red-700 hover:bg-red-50";
const tableWrap = "mt-4 overflow-x-auto rounded-xl border border-brand-100";
const rowClass = "border-b border-brand-50 last:border-0 hover:bg-brand-50/40";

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

function AcademicYearsSection({ yearId }: { yearId: string }) {
  const queryClient = useQueryClient();
  const { data: allYears, isLoading, error } = useAcademicYears();
  const data = yearOptions(allYears, yearId);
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
    <Card title="Años académicos" description="Define el calendario de cada año escolar. Archivar un año lo oculta de las listas sin borrar su historial.">
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-4 rounded-xl border border-brand-100 bg-brand-50/50 p-4 sm:grid-cols-4"
        noValidate
      >
        <p className="col-span-full -mb-1 text-sm font-semibold text-brand-900">Nuevo año académico</p>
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
            className={`${primaryBtn} w-full`}
          >
            Crear
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {isLoading && <LoadingState label="Cargando años…" />}
      {error && <ErrorState error={error} />}
      {data && data.length === 0 && <EmptyNote>Sin años todavía.</EmptyNote>}
      {data && data.length > 0 && (
        <div className={tableWrap}>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100">
              <th scope="col" className={th}>Etiqueta</th>
              <th scope="col" className={th}>Inicio</th>
              <th scope="col" className={th}>Fin</th>
              <th scope="col" className={th}>Estado</th>
              <th scope="col" className={th}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {data.map((year) => (
                <tr key={year.id} className={rowClass}>
                  <td className={td}>{year.label}</td>
                  <td className={td}>{formatDateOnly(year.starts_on)}</td>
                  <td className={td}>{formatDateOnly(year.ends_on)}</td>
                  <td className={td}>
                    <StatusBadge status={year.status} />
                  </td>
                  <td className={`${td} space-x-2`}>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.currentTarget.focus();
                        setEditingId(year.id);
                      }}
                      title="Editar"
                      aria-label={`Editar ${year.label}`}
                      className={rowIconBtn}
                    >
                      <PencilIcon /> Editar
                    </button>
                    {editingId === year.id && (
                      <YearEditDialog
                        year={year}
                        onCancel={() => setEditingId(null)}
                        onSaved={() => {
                          invalidate();
                          setEditingId(null);
                        }}
                      />
                    )}
                    <ArchiveActivateButtons
                      status={year.status}
                      disabled={statusMutation.isPending}
                      onArchive={() => statusMutation.mutate({ id: year.id, action: "archive" })}
                      onActivate={() => statusMutation.mutate({ id: year.id, action: "activate" })}
                    />
                  </td>
                </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      {statusMutation.isError && <ErrorState error={statusMutation.error} />}
    </Card>
  );
}

function YearEditDialog({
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
    formState: { errors },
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
    <AcademicDialog title={`Editar año académico · ${year.label}`} onClose={onCancel} busy={mutation.isPending}>
        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="grid gap-4 text-left whitespace-normal sm:grid-cols-2"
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
          <div className="col-span-full flex flex-row-reverse flex-wrap items-center justify-start gap-2 border-t border-brand-100 pt-4">
            <button
              type="submit"
              disabled={mutation.isPending}
              className={primaryBtn}
            >
              {mutation.isPending ? "Guardando…" : "Guardar cambios"}
            </button>
            <button type="button" onClick={onCancel} disabled={mutation.isPending} className={rowActionBtn}>
              Cancelar
            </button>
          </div>
          {mutation.isError && (
            <div className="sm:col-span-2">
              <ErrorState error={mutation.error} />
            </div>
          )}
        </form>
    </AcademicDialog>
  );
}

// --- Períodos --------------------------------------------------------------
// Período de evaluación dentro de un año académico (ej. "Primer bimestre"):
// es donde cuelga la rúbrica de cada materia-grado (pestaña "Materias por
// grado" más abajo) — ver app/modules/grading en el backend.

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

function GradingPeriodsSection({ yearId }: { yearId: string }) {
  const queryClient = useQueryClient();
  const years = useAcademicYears();
  const { activeSchoolId, me } = useAuth();
  const { data: allRows, isLoading, error } = useQuery<GradingPeriod[]>({
    queryKey: ["grading-periods", activeSchoolId, me?.id],
    queryFn: async ({ signal }) => (await apiClient.get("/grading-periods", {
      signal, params: { school_id: activeSchoolId },
    })).data,
  });
  const data = inAcademicYear(allRows, yearId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["grading-periods"] });

  const statusMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "archive" | "activate" }) =>
      (await apiClient.post(`/grading-periods/${id}/${action}`)).data,
    onSuccess: invalidate,
  });

  const yearLabel = (id: string) => years.data?.find((y) => y.id === id)?.label ?? id.slice(0, 8);
  const canCreate = (years.data?.length ?? 0) > 0;

  return (
    <Card title="Períodos" description="Bimestres o trimestres de cada año. Las rúbricas y notas se registran por período.">
      {!canCreate && (
        <p className="mb-4 rounded-lg bg-brand-50/70 px-3 py-2 text-sm text-brand-800">
          Crea al menos un año académico antes de agregar períodos.
        </p>
      )}
      <button type="button" disabled={!canCreate} onClick={() => setIsCreating(true)}
        className={primaryBtn}>
        Agregar período
      </button>
      {isCreating && (
        <GradingPeriodCreateDialog
          years={yearOptions(years.data, yearId) ?? []}
          periods={allRows ?? []}
          initialYearId={yearId}
          onClose={() => setIsCreating(false)}
          onSaved={invalidate}
        />
      )}

      {isLoading && <LoadingState label="Cargando períodos…" />}
      {error && <ErrorState error={error} />}
      {data && data.length === 0 && <EmptyNote>{yearId ? "Sin períodos en este año académico." : "Sin períodos todavía."}</EmptyNote>}
      {data && data.length > 0 && (
        <div className={tableWrap}>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100">
              <th scope="col" className={th}>Año</th>
              <th scope="col" className={th}>Nombre</th>
              <th scope="col" className={th}>Inicio</th>
              <th scope="col" className={th}>Fin</th>
              <th scope="col" className={th}>Estado</th>
              <th scope="col" className={th}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {data.map((period) => (
                <tr key={period.id} className={rowClass}>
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
                      onClick={(event) => {
                        event.currentTarget.focus();
                        setEditingId(period.id);
                      }}
                      title="Editar"
                      aria-label={`Editar ${period.name}`}
                      className={rowIconBtn}
                    >
                      <PencilIcon /> Editar
                    </button>
                    {editingId === period.id && (
                      <PeriodEditDialog
                        period={period}
                        onCancel={() => setEditingId(null)}
                        onSaved={() => {
                          invalidate();
                          setEditingId(null);
                        }}
                      />
                    )}
                    <ArchiveActivateButtons
                      status={period.status}
                      disabled={statusMutation.isPending}
                      onArchive={() => statusMutation.mutate({ id: period.id, action: "archive" })}
                      onActivate={() => statusMutation.mutate({ id: period.id, action: "activate" })}
                    />
                  </td>
                </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      {statusMutation.isError && <ErrorState error={statusMutation.error} />}
    </Card>
  );
}

function PeriodEditDialog({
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
    formState: { errors },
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
    <AcademicDialog title={`Editar período · ${period.name}`} onClose={onCancel} busy={mutation.isPending}>
        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="grid gap-4 text-left whitespace-normal sm:grid-cols-2"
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
          <div className="col-span-full flex flex-row-reverse flex-wrap items-center justify-start gap-2 border-t border-brand-100 pt-4">
            <button
              type="submit"
              disabled={mutation.isPending}
              className={primaryBtn}
            >
              {mutation.isPending ? "Guardando…" : "Guardar cambios"}
            </button>
            <button type="button" onClick={onCancel} disabled={mutation.isPending} className={rowActionBtn}>
              Cancelar
            </button>
          </div>
          {mutation.isError && (
            <div className="sm:col-span-2">
              <ErrorState error={mutation.error} />
            </div>
          )}
        </form>
    </AcademicDialog>
  );
}

// --- Grados --------------------------------------------------------------

// sort_order se mantiene como string en el formulario y se convierte a número solo
// al enviar (mismo motivo que max_score en CourseDetailPage.tsx: evita el desajuste
// de tipos input/output de z.transform con el resolver de react-hook-form).
const gradeSchema = z.object({
  name: z.string().trim().min(1, "Escribe el nombre del grado."),
  sort_order: z.string().regex(/^[1-9][0-9]*$/, "Indica un número entero mayor que cero."),
});
type GradeForm = z.infer<typeof gradeSchema>;

function GradeLevelsSection({ yearId }: { yearId: string }) {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery<GradeLevel[]>({
    queryKey: ["grade-levels"],
    queryFn: async () => (await apiClient.get("/grade-levels")).data,
  });
  const [editing, setEditing] = useState<{ id: string; focusSubjects: boolean }>();
  const selectedGrade = data?.find((grade) => grade.id === editing?.id);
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
    <Card title="Grados" description="Niveles del colegio (p. ej. Sexto grado). Desde «Materias y rúbricas» se vinculan las materias de cada grado.">
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-4 rounded-xl border border-brand-100 bg-brand-50/50 p-4 sm:grid-cols-4"
        noValidate
      >
        <p className="col-span-full -mb-1 text-sm font-semibold text-brand-900">Nuevo grado</p>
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
            className={primaryBtn}
          >
            Crear
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {isLoading && <LoadingState label="Cargando grados…" />}
      {error && <ErrorState error={error} />}
      {data && data.length === 0 && <EmptyNote>Sin grados todavía.</EmptyNote>}
      {data && data.length > 0 && (
        <div className={tableWrap}>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100">
              <th scope="col" className={th}>Nombre</th>
              <th scope="col" className={th}>Orden</th>
              <th scope="col" className={th}>Estado</th>
              <th scope="col" className={th}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {data
              .slice()
              .sort((a, b) => a.sort_order - b.sort_order)
              .map((grade) => (
                <tr key={grade.id} className={rowClass}>
                  <td className={td}>{grade.name}</td>
                  <td className={td}>{grade.sort_order}</td>
                  <td className={td}><StatusBadge status={grade.status} /></td>
                  <td className={`${td} space-x-2 whitespace-nowrap`}>
                    <button type="button" onClick={() => setEditing({ id: grade.id, focusSubjects: true })} className={rowActionBtn}>
                      Materias y rúbricas
                    </button>
                    <button type="button" onClick={() => setEditing({ id: grade.id, focusSubjects: false })}
                      title="Editar" aria-label={`Editar ${grade.name}`} className={rowIconBtn}>
                      <PencilIcon /> Editar
                    </button>
                    <ArchiveActivateButtons
                      status={grade.status}
                      disabled={statusMutation.isPending}
                      onArchive={() => statusMutation.mutate({ id: grade.id, action: "archive" })}
                      onActivate={() => statusMutation.mutate({ id: grade.id, action: "activate" })}
                    />
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
        </div>
      )}
      {statusMutation.isError && <ErrorState error={statusMutation.error} />}
      {selectedGrade && editing && (
        <GradeEditDialog
          key={selectedGrade.id}
          grade={selectedGrade}
          yearId={yearId}
          focusSubjects={editing.focusSubjects}
          onClose={() => setEditing(undefined)}
          onSaved={invalidate}
        />
      )}
    </Card>
  );
}

function AcademicDialog({ title, subtitle, children, onClose, busy = false }: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  function dismiss() {
    dialog.current?.close();
    onClose();
  }

  return (
    <dialog ref={dialog} aria-labelledby={titleId}
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-4xl overflow-visible rounded-2xl bg-white text-brand-900 shadow-2xl backdrop:bg-brand-900/50 backdrop:backdrop-blur-[2px]"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) dismiss();
      }}>
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-2xl">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-brand-100 bg-brand-50/50 px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="break-words font-display text-lg font-semibold">{title}</h2>
            {subtitle}
          </div>
          <button type="button" aria-label="Cerrar" onClick={dismiss} disabled={busy}
            className="focus-ring grid size-9 shrink-0 place-items-center rounded-full text-brand-700 hover:bg-brand-100 disabled:opacity-50">
            <CloseIcon />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">{children}</div>
      </div>
    </dialog>
  );
}

function GradeEditDialog({ grade, yearId, focusSubjects, onClose, onSaved }: {
  grade: GradeLevel;
  yearId: string;
  focusSubjects: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const id = useId();
  const { register, handleSubmit, reset, formState: { errors, isDirty } } = useForm<GradeForm>({
    resolver: zodResolver(gradeSchema),
    defaultValues: { name: grade.name, sort_order: String(grade.sort_order) },
  });
  const save = useMutation({
    mutationFn: async (values: GradeForm) =>
      (await apiClient.patch<GradeLevel>(`/grade-levels/${grade.id}`, {
        name: values.name, sort_order: Number(values.sort_order),
      })).data,
    onSuccess: (result) => {
      reset({ name: result.name, sort_order: String(result.sort_order) });
      onSaved();
    },
  });

  return (
    <AcademicDialog title={`Editar grado · ${grade.name}`} onClose={onClose} busy={save.isPending}>
      <form noValidate onSubmit={handleSubmit((values) => {
        if (!save.isPending) save.mutate(values);
      })}>
        <fieldset className="grid items-start gap-3 sm:grid-cols-[1fr_8rem_auto]" disabled={save.isPending}>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-brand-900" htmlFor={`${id}-name`}>Nombre del grado</label>
            <input id={`${id}-name`} className={inputClass} autoFocus={!focusSubjects}
              aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? `${id}-name-error` : undefined}
              {...register("name")} />
            {errors.name && <p id={`${id}-name-error`} role="alert" className="mt-1 text-xs text-red-700">{errors.name.message}</p>}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium text-brand-900" htmlFor={`${id}-order`}>Orden</label>
            <input id={`${id}-order`} type="number" min={1} step={1} className={inputClass}
              aria-invalid={Boolean(errors.sort_order)} aria-describedby={errors.sort_order ? `${id}-order-error` : undefined}
              {...register("sort_order")} />
            {errors.sort_order && <p id={`${id}-order-error`} role="alert" className="mt-1 text-xs text-red-700">{errors.sort_order.message}</p>}
          </div>
          <button type="submit" disabled={!isDirty || save.isPending}
            className={`${primaryBtn} sm:mt-[1.875rem]`}>
            {save.isPending ? "Guardando…" : "Guardar grado"}
          </button>
        </fieldset>
        {save.isError && <div className="mt-2"><ErrorState error={save.error} /></div>}
        {save.isSuccess && !isDirty && <p role="status" className="mt-2 text-sm text-emerald-700">Grado actualizado.</p>}
      </form>
      <GradeSubjectsPanel gradeLevel={grade} yearId={yearId} focusSearch={focusSubjects} />
    </AcademicDialog>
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

function normalizeSubjectSearch(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");
}

function GradeSubjectsPanel({ gradeLevel, yearId, focusSearch }: {
  gradeLevel: GradeLevel;
  yearId: string;
  focusSearch: boolean;
}) {
  const queryClient = useQueryClient();
  const years = useAcademicYears();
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
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterYear, setFilterYear] = useState("");
  const [detailRowId, setDetailRowId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<GradeSubjectForm>({ resolver: zodResolver(gradeSubjectSchema), defaultValues: { academic_year_id: yearId } });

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

  const rows = inAcademicYear(subjectGradeLevels.data, yearId)?.filter(
    (row) => row.grade_level_id === gradeLevel.id,
  ) ?? [];
  const subjectsById = new Map(subjects.data?.map((subject) => [subject.id, subject]));
  const yearLabel = (id: string) => years.data?.find((year) => year.id === id)?.label ?? id.slice(0, 8);
  const subjectName = (id: string) => subjectsById.get(id)?.name ?? id.slice(0, 8);
  const yearIds = new Set(rows.map((row) => row.academic_year_id));
  const term = normalizeSubjectSearch(search.trim());
  const matchingRows = rows.filter((row) =>
    (!filterStatus || row.status === filterStatus) &&
    (!filterYear || row.academic_year_id === filterYear) &&
    (!term || normalizeSubjectSearch(
      [subjectName(row.subject_id), subjectsById.get(row.subject_id)?.code].join(" "),
    ).includes(term)),
  ).sort((a, b) => subjectName(a.subject_id).localeCompare(subjectName(b.subject_id), "es"));
  const canCreate = (years.data?.length ?? 0) > 0 && (subjects.data?.length ?? 0) > 0;
  const isLoading = subjectGradeLevels.isLoading || subjects.isLoading;
  const loadError = subjectGradeLevels.error ?? subjects.error;

  return (
    <section className="space-y-3 border-t border-brand-100 pt-4">
      <h3 className="font-semibold text-brand-900">Materias asociadas</h3>
      {isLoading && <LoadingState label="Cargando materias…" />}
      {loadError && <ErrorState error={loadError} />}
      {!isLoading && !loadError && rows.length === 0 && (
        <p className="text-sm text-brand-700">
          {yearId ? "Este grado no tiene materias asociadas en el año seleccionado." : "Este grado todavía no tiene materias asociadas."}
        </p>
      )}
      {!isLoading && !loadError && rows.length > 0 && (
        <>
          <div className="grid gap-2 sm:grid-cols-3">
            <input type="search" aria-label="Buscar materias por nombre o código"
              placeholder="Buscar por nombre o código…" autoFocus={focusSearch} className={inputClass}
              value={search} onChange={(event) => setSearch(event.target.value)} />
            {!yearId && (
              <select aria-label="Filtrar materias por año" className={inputClass}
                value={filterYear} onChange={(event) => setFilterYear(event.target.value)}>
                <option value="">Todos los años</option>
                {years.data?.filter((year) => yearIds.has(year.id)).map((year) => (
                  <option key={year.id} value={year.id}>{year.label}</option>
                ))}
              </select>
            )}
            <select aria-label="Filtrar materias por estado" className={inputClass}
              value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)}>
              <option value="">Todos los estados</option>
              <option value="active">Activas</option>
              <option value="archived">Archivadas</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-xs text-brand-700">{matchingRows.length} de {rows.length} materias</p>
            {(search || filterYear || filterStatus) && (
              <button type="button" className={rowActionBtn} onClick={() => {
                setSearch("");
                setFilterYear("");
                setFilterStatus("");
              }}>Limpiar filtros</button>
            )}
          </div>
          {matchingRows.length === 0 && <p className="text-sm text-brand-700">No hay materias que coincidan con los filtros.</p>}
        </>
      )}
      {!isLoading && !loadError && matchingRows.length > 0 && (
        <div className={tableWrap}>
          <table aria-label="Materias asociadas" className="w-full border-collapse">
            <thead>
              <tr className="border-b border-brand-100">
                <th scope="col" className={th}>Materia</th>
                <th scope="col" className={th}>Año</th>
                <th scope="col" className={th}>Estado</th>
                <th scope="col" className={th}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {matchingRows.map((row) => (
                <SubjectGradeLevelRow
                  key={row.id}
                  row={row}
                  subjectName={subjectName}
                  subjectCode={subjectsById.get(row.subject_id)?.code}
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

      <details className="rounded-xl border border-brand-100 bg-brand-50/50 p-4">
        <summary className="focus-ring cursor-pointer rounded text-sm font-semibold text-brand-900">Vincular materia</summary>
        <div className="mt-3">
          {!canCreate && (
            <p className="mb-2 text-xs text-brand-600">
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
                {yearOptions(years.data, yearId)?.map((year) => (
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
                className={`${primaryBtn} w-full`}
              >
                Vincular materia
              </button>
            </div>
          </form>
          {createMutation.isError && <ErrorState error={createMutation.error} />}
        </div>
      </details>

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
    </section>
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
  subjectCode,
  yearLabel,
  linkedCourseCount,
  onOpenDetail,
  statusMutationPending,
  onArchive,
  onActivate,
}: {
  row: SubjectGradeLevel;
  subjectName: (id: string) => string;
  subjectCode?: string;
  yearLabel: (id: string) => string;
  linkedCourseCount: number;
  onOpenDetail: () => void;
  statusMutationPending: boolean;
  onArchive: () => void;
  onActivate: () => void;
}) {
  return (
    <tr className={rowClass}>
      <td className={td}>
        <p className="font-medium">{subjectName(row.subject_id)}</p>
        {subjectCode && <p className="text-xs text-brand-600">{subjectCode}</p>}
      </td>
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
    <AcademicDialog
      title={subjectName(row.subject_id)}
      subtitle={<p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-brand-700">
        {gradeLevel.name} · {yearLabel(row.academic_year_id)} <StatusBadge status={row.status} />
      </p>}
      onClose={onClose}
      busy={createMutation.isPending}
    >
      <section>
        <h3 className="mb-2 text-sm font-semibold text-brand-900">
          Cursos vinculados ({linkedCourses.length})
        </h3>
        {linkedCourses.length === 0 ? (
          <p className="text-xs text-brand-600">
            Todavía no hay cursos de {subjectName(row.subject_id)} para este grado/año.
          </p>
        ) : (
          <div className={tableWrap}>
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-brand-100">
                  <th scope="col" className={th}>Sección</th>
                  <th scope="col" className={th}>Docente(s)</th>
                  <th scope="col" className={th}>Modalidad</th>
                  <th scope="col" className={th}>Inicio</th>
                  <th scope="col" className={th}>Fin</th>
                  <th scope="col" className={th}>Estado</th>
                </tr>
              </thead>
              <tbody>
                {linkedCourses.map((course) => {
                  const section = sections.find((s) => s.id === course.section_id);
                  return (
                    <tr key={course.id} className={rowClass}>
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
                <p className="text-xs text-brand-600 sm:col-span-4">
                  No hay secciones de {gradeLevel.name} para el año de esta materia; crea una
                  en la pestaña "Secciones" primero.
                </p>
              )}
              <div className="flex items-end gap-2 sm:col-span-4">
                <button
                  type="submit"
                  disabled={isSubmitting || eligibleSections.length === 0}
                  className={primaryBtn}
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
    </AcademicDialog>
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
        <p className="text-xs text-brand-600">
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
          <p className="mb-2 text-xs text-brand-600">Todavía no hay rúbrica para este período.</p>
          <button
            type="button"
            onClick={() => createRubricMutation.mutate()}
            disabled={createRubricMutation.isPending}
            className={primaryBtn}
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
                <span className="text-xs text-brand-700">¿Eliminar esta rúbrica?</span>
                <button
                  type="button"
                  onClick={() => deleteRubricMutation.mutate()}
                  disabled={deleteRubricMutation.isPending}
                  className={dangerBtn}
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
                className={dangerGhostBtn}
              >
                Eliminar rúbrica
              </button>
            )}
          </div>
          {deleteRubricMutation.isError && <ErrorState error={deleteRubricMutation.error} />}

          {criteria.isLoading && <LoadingState label="Cargando criterios…" />}
          {criteria.error && <ErrorState error={criteria.error} />}
          {criteria.data && criteria.data.length === 0 && (
            <p className="mb-2 text-xs text-brand-600">Esta rúbrica todavía no tiene criterios.</p>
          )}
          {criteria.data && criteria.data.length > 0 && (
            <div className={tableWrap}>
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-brand-100">
                    <th scope="col" className={th}>Criterio</th>
                    <th scope="col" className={th}>Puntaje máximo</th>
                    <th scope="col" className={th}>Estado</th>
                    <th scope="col" className={th}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {criteria.data.map((criterion) => (
                    <tr key={criterion.id} className={rowClass}>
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
              <p className="mt-1 text-xs text-brand-600">
                Escala total (criterios activos): {totalPoints} puntos.
              </p>
            </div>
          )}

          {remainingPoints === 0 ? (
            <p className="text-xs text-brand-600">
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
                className={`${rowActionBtn} min-h-10 w-full`}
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
    <Card title="Materias" description="Catálogo de materias del colegio. Se asocian a cada grado desde la pestaña Grados.">
      <p className="mb-4 rounded-lg bg-brand-50/70 px-3 py-2 text-sm text-brand-800">
        Este es el catálogo general del colegio (código y nombre). Para vincular una materia a
        un grado y configurar su rúbrica de evaluación, ve a la pestaña "Grados".
      </p>
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-4 rounded-xl border border-brand-100 bg-brand-50/50 p-4 sm:grid-cols-4"
        noValidate
      >
        <p className="col-span-full -mb-1 text-sm font-semibold text-brand-900">Nueva materia</p>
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
            className={primaryBtn}
          >
            Crear
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {isLoading && <LoadingState label="Cargando materias…" />}
      {error && <ErrorState error={error} />}
      {data && data.length === 0 && (
        <EmptyNote>Sin materias todavía.</EmptyNote>
      )}
      {data && data.length > 0 && (
        <div className={tableWrap}>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100">
              <th scope="col" className={th}>Código</th>
              <th scope="col" className={th}>Nombre</th>
              <th scope="col" className={th}>Estado</th>
              <th scope="col" className={th}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {data.map((subject) => (
                <tr key={subject.id} className={rowClass}>
                  <td className={td}>{subject.code}</td>
                  <td className={td}>{subject.name}</td>
                  <td className={td}>
                    <StatusBadge status={subject.status} />
                  </td>
                  <td className={`${td} space-x-2`}>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.currentTarget.focus();
                        setEditingId(subject.id);
                      }}
                      title="Editar"
                      aria-label={`Editar ${subject.name}`}
                      className={rowIconBtn}
                    >
                      <PencilIcon /> Editar
                    </button>
                    {editingId === subject.id && (
                      <SubjectEditDialog
                        subject={subject}
                        onCancel={() => setEditingId(null)}
                        onSaved={() => {
                          invalidate();
                          setEditingId(null);
                        }}
                      />
                    )}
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
            ))}
          </tbody>
        </table>
        </div>
      )}
      {statusMutation.isError && <ErrorState error={statusMutation.error} />}
    </Card>
  );
}

function SubjectEditDialog({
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
    formState: { errors },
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
    <AcademicDialog title={`Editar materia · ${subject.name}`} onClose={onCancel} busy={mutation.isPending}>
        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="grid gap-4 text-left whitespace-normal sm:grid-cols-2"
          noValidate
        >
          <Field label="Código" error={errors.code?.message}>
            <input className={inputClass} {...register("code")} />
          </Field>
          <Field label="Nombre" error={errors.name?.message}>
            <input className={inputClass} {...register("name")} />
          </Field>
          <div className="col-span-full flex flex-row-reverse flex-wrap items-center justify-start gap-2 border-t border-brand-100 pt-4">
            <button
              type="submit"
              disabled={mutation.isPending}
              className={primaryBtn}
            >
              {mutation.isPending ? "Guardando…" : "Guardar cambios"}
            </button>
            <button type="button" onClick={onCancel} disabled={mutation.isPending} className={rowActionBtn}>
              Cancelar
            </button>
          </div>
          {mutation.isError && (
            <div className="sm:col-span-2">
              <ErrorState error={mutation.error} />
            </div>
          )}
        </form>
    </AcademicDialog>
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
  const years = useAcademicYears();
  const grades = useQuery<GradeLevel[]>({
    queryKey: ["grade-levels"],
    queryFn: async () => (await apiClient.get("/grade-levels")).data,
  });
  const yearLabel = (id: string) => years.data?.find((y) => y.id === id)?.label ?? id.slice(0, 8);
  const gradeName = (id: string) => grades.data?.find((g) => g.id === id)?.name ?? id.slice(0, 8);
  return { years, grades, yearLabel, gradeName };
}

function SectionsSection({ yearId }: { yearId: string }) {
  const queryClient = useQueryClient();
  const { years, grades, yearLabel, gradeName } = useYearsAndGrades();
  const { data: allRows, isLoading, error } = useQuery<Section[]>({
    queryKey: ["sections"],
    queryFn: async () => (await apiClient.get("/sections")).data,
  });
  const data = inAcademicYear(allRows, yearId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<SectionForm>({ resolver: zodResolver(sectionSchema), defaultValues: { academic_year_id: yearId } });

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
    <Card title="Secciones" description="Grupos de alumnos de un grado en un año (p. ej. 6.° A).">
      {!canCreate && (
        <p className="mb-4 rounded-lg bg-brand-50/70 px-3 py-2 text-sm text-brand-800">
          Crea al menos un año académico y un grado antes de agregar secciones.
        </p>
      )}
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-4 rounded-xl border border-brand-100 bg-brand-50/50 p-4 sm:grid-cols-4"
        noValidate
      >
        <p className="col-span-full -mb-1 text-sm font-semibold text-brand-900">Nueva sección</p>
        <Field label="Año académico" error={errors.academic_year_id?.message}>
          <select className={inputClass} {...register("academic_year_id")}>
            <option value="">Selecciona…</option>
            {yearOptions(years.data, yearId)?.map((year) => (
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
            className={`${primaryBtn} w-full`}
          >
            Crear
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {isLoading && <LoadingState label="Cargando secciones…" />}
      {error && <ErrorState error={error} />}
      {data && data.length === 0 && (
        <EmptyNote>{yearId ? "Sin secciones en este año académico." : "Sin secciones todavía."}</EmptyNote>
      )}
      {data && data.length > 0 && (
        <div className={tableWrap}>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-brand-100">
              <th scope="col" className={th}>Año</th>
              <th scope="col" className={th}>Grado</th>
              <th scope="col" className={th}>Nombre</th>
              <th scope="col" className={th}>Estado</th>
              <th scope="col" className={th}>Acciones</th>
            </tr>
          </thead>
          <tbody>
            {data.map((section) => (
                <tr key={section.id} className={rowClass}>
                  <td className={td}>{yearLabel(section.academic_year_id)}</td>
                  <td className={td}>{gradeName(section.grade_level_id)}</td>
                  <td className={td}>{section.name}</td>
                  <td className={td}>
                    <StatusBadge status={section.status} />
                  </td>
                  <td className={`${td} space-x-2`}>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.currentTarget.focus();
                        setEditingId(section.id);
                      }}
                      title="Editar"
                      aria-label={`Editar ${section.name}`}
                      className={rowIconBtn}
                    >
                      <PencilIcon /> Editar
                    </button>
                    {editingId === section.id && (
                      <SectionEditDialog
                        section={section}
                        years={years.data ?? []}
                        grades={grades.data ?? []}
                        onCancel={() => setEditingId(null)}
                        onSaved={() => {
                          invalidate();
                          setEditingId(null);
                        }}
                      />
                    )}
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
            ))}
          </tbody>
        </table>
        </div>
      )}
      {statusMutation.isError && <ErrorState error={statusMutation.error} />}
    </Card>
  );
}

function SectionEditDialog({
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
    formState: { errors },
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
    <AcademicDialog title={`Editar sección · ${section.name}`} onClose={onCancel} busy={mutation.isPending}>
        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="grid gap-4 text-left whitespace-normal sm:grid-cols-2"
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
          <div className="col-span-full flex flex-row-reverse flex-wrap items-center justify-start gap-2 border-t border-brand-100 pt-4">
            <button
              type="submit"
              disabled={mutation.isPending}
              className={primaryBtn}
            >
              {mutation.isPending ? "Guardando…" : "Guardar cambios"}
            </button>
            <button type="button" onClick={onCancel} disabled={mutation.isPending} className={rowActionBtn}>
              Cancelar
            </button>
          </div>
          {mutation.isError && (
            <div className="sm:col-span-2">
              <ErrorState error={mutation.error} />
            </div>
          )}
        </form>
    </AcademicDialog>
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

function CoursesSection({ yearId }: { yearId: string }) {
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
  const yearView = useCourseYears(inAcademicYear(data, yearId) ?? [], years.data, years.isSuccess);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    control,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<CourseForm>({
    resolver: zodResolver(courseSchema),
    defaultValues: { modality: "virtual", academic_year_id: yearId },
  });

  const formYearId = watch("academic_year_id");
  const selectedSection = sections.data?.find((section) => section.id === watch("section_id"));
  const availableSections = inAcademicYear(sections.data, formYearId);
  const availableSubjects = inAcademicYear(subjectGradeLevels.data, formYearId)?.filter(
    (row) => !selectedSection || row.grade_level_id === selectedSection.grade_level_id,
  );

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
    (availableSections?.length ?? 0) > 0 &&
    (availableSubjects?.length ?? 0) > 0;

  return (
    <Card title="Cursos" description="Una materia dictada a una sección, con fechas, modalidad, docentes y horario.">
      {!canCreate && (
        <p className="mb-4 rounded-lg bg-brand-50/70 px-3 py-2 text-sm text-brand-800">
          Configura una sección y vincula una materia a su grado en el año correspondiente antes de crear cursos.
        </p>
      )}
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-4 rounded-xl border border-brand-100 bg-brand-50/50 p-4 sm:grid-cols-3"
        noValidate
      >
        <p className="col-span-full -mb-1 text-sm font-semibold text-brand-900">Nuevo curso</p>
        <Field label="Año académico" error={errors.academic_year_id?.message}>
          <select className={inputClass} {...register("academic_year_id", { onChange: () => {
            setValue("section_id", "");
            setValue("subject_grade_level_id", "");
          } })}>
            <option value="">Selecciona…</option>
            {yearOptions(years.data, yearId)?.map((year) => (
              <option key={year.id} value={year.id}>
                {year.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Sección" error={errors.section_id?.message}>
          <select className={inputClass} {...register("section_id", { onChange: () => setValue("subject_grade_level_id", "") })}>
            <option value="">Selecciona…</option>
            {availableSections?.map((section) => (
              <option key={section.id} value={section.id}>
                {sectionLabel(section.id)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Materia-grado" error={errors.subject_grade_level_id?.message}>
          <select className={inputClass} {...register("subject_grade_level_id")}>
            <option value="">Selecciona…</option>
            {availableSubjects?.map((row) => (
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
            className={`${primaryBtn} w-full`}
          >
            Crear
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {isLoading && <LoadingState label="Cargando cursos…" />}
      {error && <ErrorState error={error} />}
      {data && years.data && !yearId && (
        <div className="mt-5"><CourseYearControls state={yearView} showYearFilter={false} /></div>
      )}
      {data && yearView.count === 0 && (
        <EmptyNote>
          {yearId ? "No hay cursos en este año académico." : "Sin cursos todavía."}
        </EmptyNote>
      )}
      {yearView.count > 0 && (
        <div className={tableWrap}>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-brand-100">
                <th scope="col" className={th}>Materia</th>
                <th scope="col" className={th}>Sección</th>
                <th scope="col" className={th}>Año</th>
                <th scope="col" className={th}>Docente</th>
                <th scope="col" className={th}>Modalidad</th>
                <th scope="col" className={th}>Inicio</th>
                <th scope="col" className={th}>Fin</th>
                <th scope="col" className={th}>Estado</th>
                <th scope="col" className={th}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {yearView.groups.map((group) => (
                <Fragment key={group.id}>
                  {group.label && (
                    <tr className="border-y border-brand-100 bg-brand-100/50">
                      <th colSpan={9} scope="colgroup" className="px-3 py-2 text-left text-sm font-semibold text-brand-900">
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
      <tr className={rowClass}>
        <td className={td}>{subjectGradeLevelLabel(course.subject_grade_level_id)}</td>
        <td className={td}>{sectionLabel(course.section_id)}</td>
        <td className={td}>{yearLabel(course.academic_year_id)}</td>
        <td className={td}>
          {course.teacher_user_ids.length > 0 ? (
            course.teacher_user_ids.map(teacherName).join(", ")
          ) : (
            <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200">Sin asignar</span>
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
          <button type="button" onClick={onToggleExpanded} aria-expanded={expanded} className={rowActionBtn}>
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
        <tr className="border-b border-brand-100 bg-brand-50/60">
          <td colSpan={9} className="space-y-4 p-4">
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
                  className={`${primaryBtn} w-full`}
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
              <p className="mb-2 text-sm font-semibold text-brand-900">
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
                  className={rowActionBtn}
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
      <p className="mb-2 text-sm font-semibold text-brand-900">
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
      {slots.length === 0 && <p className="mb-2 text-xs text-brand-600">Sin franjas todavía.</p>}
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
          className={primaryBtn}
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

function EnrollmentsSection({ yearId }: { yearId: string }) {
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
  const subjects = useQuery<Subject[]>({
    queryKey: ["subjects"],
    queryFn: async () => (await apiClient.get("/subjects")).data,
  });
  const subjectGradeLevels = useQuery<SubjectGradeLevel[]>({
    queryKey: ["subject-grade-levels"],
    queryFn: async () => (await apiClient.get("/subject-grade-levels")).data,
  });
  // Nombre legible del curso (antes se mostraba un fragmento del id).
  const courseLabel = (course: Course) => {
    if (course.name) return course.name;
    const link = subjectGradeLevels.data?.find((row) => row.id === course.subject_grade_level_id);
    return subjects.data?.find((subject) => subject.id === link?.subject_id)?.name ?? "Curso sin nombre";
  };

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    control,
    formState: { errors, isSubmitting },
  } = useForm<EnrollmentForm>({ resolver: zodResolver(enrollmentSchema), defaultValues: { academic_year_id: yearId } });

  const formYearId = watch("academic_year_id");
  const availableSections = inAcademicYear(sections.data, formYearId);
  const selectedSectionId = watch("section_id");
  const selectedStudentId = watch("student_id");
  const coursesInSection = inAcademicYear(courses.data, formYearId)?.filter((c) => c.section_id === selectedSectionId) ?? [];

  const studentEnrollments = useQuery<EnrollmentRecord[]>({
    queryKey: ["students", selectedStudentId, "enrollments"],
    queryFn: async () => (await apiClient.get(`/students/${selectedStudentId}/enrollments`)).data,
    enabled: Boolean(selectedStudentId),
  });

  const visibleEnrollments = inAcademicYear(studentEnrollments.data, yearId);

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
    <Card title="Inscripciones" description="Matrícula individual de un alumno en una sección y sus cursos. Para muchos alumnos usa «Matrícula masiva».">
      {!canCreate && (
        <p className="mb-4 rounded-lg bg-brand-50/70 px-3 py-2 text-sm text-brand-800">
          Crea al menos un alumno (en Administración &gt; Alumnos), un año académico y una sección
          antes de matricular.
        </p>
      )}
      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-4 rounded-xl border border-brand-100 bg-brand-50/50 p-4 sm:grid-cols-4"
        noValidate
      >
        <p className="col-span-full -mb-1 text-sm font-semibold text-brand-900">Nueva inscripción</p>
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
          <select className={inputClass} {...register("academic_year_id", { onChange: () => {
            setValue("section_id", "");
            setSelectedCourseIds([]);
          } })}>
            <option value="">Selecciona…</option>
            {yearOptions(years.data, yearId)?.map((year) => (
              <option key={year.id} value={year.id}>
                {year.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Sección" error={errors.section_id?.message}>
          <select className={inputClass} {...register("section_id", { onChange: () => setSelectedCourseIds([]) })}>
            <option value="">Selecciona…</option>
            {availableSections?.map((section) => (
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
            <p className="mb-2 text-sm font-semibold text-brand-900">
              Cursos de esa sección en los que también matricular (opcional)
            </p>
            {coursesInSection.length === 0 ? (
              <p className="text-xs text-brand-600">Esa sección todavía no tiene cursos.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  {coursesInSection.map((course) => {
                    const hasTeacher = course.teacher_user_ids.length > 0;
                    const checked = selectedCourseIds.includes(course.id);
                    return (
                      <label
                        key={course.id}
                        className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm ${
                          !hasTeacher
                            ? "cursor-not-allowed border-dashed border-brand-200 text-brand-400"
                            : checked
                              ? "cursor-pointer border-brand-700 bg-brand-800 text-white"
                              : "cursor-pointer border-brand-200 bg-white text-brand-900 hover:border-brand-300"
                        }`}
                        title={
                          hasTeacher
                            ? undefined
                            : "Asigna un docente encargado a este curso antes de matricular alumnos."
                        }
                      >
                        <input
                          type="checkbox"
                          className="focus-ring size-4 accent-brand-600"
                          disabled={!hasTeacher}
                          checked={checked}
                          onChange={() => toggleCourse(course.id)}
                        />
                        {courseLabel(course)}
                        {!hasTeacher && <span className="text-xs">(sin docente)</span>}
                      </label>
                    );
                  })}
                </div>
                {coursesInSection.some((course) => course.teacher_user_ids.length > 0) && (
                  <button type="button" className="focus-ring mt-2 rounded-full px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100"
                    onClick={() => setSelectedCourseIds(
                      coursesInSection.filter((course) => course.teacher_user_ids.length > 0).map((course) => course.id),
                    )}>
                    Seleccionar todos los cursos con docente
                  </button>
                )}
              </>
            )}
          </div>
        )}

        <div className="flex items-end">
          <button
            type="submit"
            disabled={isSubmitting || !canCreate}
            className={`${primaryBtn} w-full`}
          >
            Matricular
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}

      {selectedStudentId && selectedStudent && (
        <div className="mt-6 border-t border-brand-100 pt-5">
          <p className="mb-2 text-sm font-semibold text-brand-900">
            Historial de matrículas de {studentLabel(selectedStudent)}
          </p>
          {studentEnrollments.isLoading && <LoadingState label="Cargando matrículas…" />}
          {studentEnrollments.error && <ErrorState error={studentEnrollments.error} />}
          {visibleEnrollments && visibleEnrollments.length === 0 && (
            <p className="text-xs text-brand-600">{yearId ? "Sin matrículas en este año académico." : "Sin matrículas todavía."}</p>
          )}
          {visibleEnrollments && visibleEnrollments.length > 0 && (
            <div className={tableWrap}>
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-brand-100">
                  <th scope="col" className={th}>Sección</th>
                  <th scope="col" className={th}>Año</th>
                  <th scope="col" className={th}>Inicio</th>
                  <th scope="col" className={th}>Fin</th>
                  <th scope="col" className={th}>Estado</th>
                </tr>
              </thead>
              <tbody>
                {visibleEnrollments.map((enrollment) => (
                  <tr key={enrollment.id} className={rowClass}>
                    <td className={td}>{sectionLabel(enrollment.section_id)}</td>
                    <td className={td}>{yearLabel(enrollment.academic_year_id)}</td>
                    <td className={td}>{formatDateOnly(enrollment.starts_on)}</td>
                    <td className={td}>{enrollment.ends_on ? formatDateOnly(enrollment.ends_on) : "—"}</td>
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
