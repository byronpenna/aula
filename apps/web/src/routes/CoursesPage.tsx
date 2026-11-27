import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { apiClient } from "../lib/apiClient";
import type { AcademicYear, Course, CourseModality } from "../lib/types";
import { EmptyState, ErrorState } from "../components/States";
import { useAuth } from "../context/AuthContext";
import { CourseYearControls, useCourseYears } from "../components/CourseYearControls";
import { CalendarIcon, ChevronRightIcon, CloseIcon } from "../components/icons";
import { formatDateOnly } from "../lib/dates";

const MODALITY_LABELS: Record<CourseModality, string> = {
  presencial: "Presencial",
  virtual: "Virtual",
  mixto: "Mixto",
};

type StatusFilter = "active" | "archived" | "all";
const STATUS_FILTERS: { key: StatusFilter; label: string }[] = [
  { key: "active", label: "Activos" },
  { key: "archived", label: "Archivados" },
  { key: "all", label: "Todos" },
];

// starts_on/ends_on llegan como fechas ISO (YYYY-MM-DD); se muestran como rango
// corto en dd/mm/yyyy para que la tarjeta comunique vigencia sin abrir el detalle.
function formatCourseTerm(startsOn: string, endsOn: string): string {
  return `${formatDateOnly(startsOn)} – ${formatDateOnly(endsOn)}`;
}

function formatTeacherCount(count: number): string {
  if (count === 0) return "Sin docente asignado";
  return count === 1 ? "1 docente" : `${count} docentes`;
}

// Los nombres de curso siguen el patrón "Materia · Sección" (p. ej. "Matemática ·
// 1.° Comunicaciones"): se separan para que la materia sea el título y la sección
// un subtítulo, en vez de truncar todo en una sola línea.
function splitCourseName(name: string | null): { title: string; subtitle: string | null } {
  if (!name) return { title: "Curso sin nombre asignado", subtitle: null };
  const [title, ...rest] = name.split(" · ");
  return { title, subtitle: rest.length ? rest.join(" · ") : null };
}

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function CoursesPage() {
  const { activeSchoolId, me } = useAuth();
  const roles = me?.memberships.find((membership) => membership.school_id === activeSchoolId)?.roles ?? [];
  const canOrganize = roles.includes("school_admin") || roles.includes("coordinator");
  return (
    <CourseList key={activeSchoolId} schoolId={activeSchoolId} userId={me?.id} canOrganize={canOrganize} />
  );
}

function CourseList({ schoolId, userId, canOrganize }: {
  schoolId: string | null; userId: string | undefined; canOrganize: boolean;
}) {
  const searchId = useId();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");

  const { data, isLoading, error } = useQuery<Course[]>({
    queryKey: ["courses", "list", schoolId, userId],
    queryFn: async ({ signal }) =>
      (await apiClient.get("/courses", { signal, params: { school_id: schoolId } })).data,
  });

  const years = useQuery<AcademicYear[]>({
    queryKey: ["academic-years", schoolId, userId],
    queryFn: async ({ signal }) =>
      (await apiClient.get("/academic-years", { signal, params: { school_id: schoolId } })).data,
    enabled: canOrganize,
  });

  const courses = data ?? [];
  const hasArchived = courses.some((course) => course.status !== "active");
  const effectiveStatus: StatusFilter = hasArchived ? statusFilter : "all";
  const query = normalize(search.trim());
  const filtered = courses.filter(
    (course) =>
      (effectiveStatus === "all" ||
        (effectiveStatus === "active" ? course.status === "active" : course.status !== "active")) &&
      (!query || normalize(course.name ?? "").includes(query)),
  );
  const yearView = useCourseYears(filtered, years.data, canOrganize && years.isSuccess);
  const isFiltering = Boolean(query) || (hasArchived && statusFilter !== "all");

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-brand-900 sm:text-3xl">Cursos</h1>
          <p className="mt-1 text-sm text-brand-700">
            {canOrganize
              ? "Todos los cursos del colegio. Entra a uno para ver tareas, notas, asistencia y conducta."
              : "Tus cursos de este año. Entra a uno para ver tareas, materiales y notas."}
          </p>
        </div>
        {data && (
          <p className="text-sm font-medium text-brand-700" aria-live="polite">
            {yearView.count === courses.length
              ? `${courses.length} ${courses.length === 1 ? "curso" : "cursos"}`
              : `${yearView.count} de ${courses.length} cursos`}
          </p>
        )}
      </header>

      {courses.length > 0 && (
        <div className="flex flex-col gap-3 rounded-2xl border border-brand-100 bg-white p-3 shadow-sm sm:p-4 lg:flex-row lg:items-end">
          <div className="min-w-0 flex-1">
            <label htmlFor={searchId} className="mb-1 block text-xs font-medium text-brand-700">
              Buscar curso
            </label>
            <div className="relative">
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-brand-500"
              >
                <circle cx="8.5" cy="8.5" r="5.5" />
                <path d="m13 13 4 4" />
              </svg>
              <input
                id={searchId}
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Materia o sección, p. ej. Matemática"
                className="focus-ring block min-h-11 w-full rounded-xl border border-brand-100 bg-brand-50/50 pl-9 pr-3 text-sm text-brand-900 placeholder:text-brand-400 focus:bg-white"
              />
            </div>
          </div>

          {hasArchived && (
            <fieldset className="shrink-0">
              <legend className="mb-1 text-xs font-medium text-brand-700">Estado</legend>
              <div className="inline-flex rounded-xl bg-brand-50 p-1 ring-1 ring-inset ring-brand-100">
                {STATUS_FILTERS.map((option) => (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={statusFilter === option.key}
                    onClick={() => setStatusFilter(option.key)}
                    className={`focus-ring min-h-9 rounded-lg px-3 text-sm font-medium transition-colors ${
                      statusFilter === option.key
                        ? "bg-white text-brand-900 shadow-sm ring-1 ring-brand-100"
                        : "text-brand-700 hover:text-brand-900"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {canOrganize && years.data && years.data.length > 0 && (
            <div className="shrink-0">
              <CourseYearControls state={yearView} />
            </div>
          )}
        </div>
      )}
      {canOrganize && years.isError && <ErrorState error={years.error} />}

      {isLoading && <CourseGridSkeleton />}
      {error && <ErrorState error={error} />}

      {data && courses.length === 0 && (
        <EmptyState
          title="Todavía no tienes cursos"
          description={
            canOrganize
              ? "Crea cursos desde Administración > Academia para que aparezcan aquí."
              : "Cuando te asignen o matriculen en un curso, aparecerá aquí."
          }
        />
      )}

      {data && courses.length > 0 && yearView.count === 0 && (
        <div className="rounded-2xl border border-dashed border-brand-200 bg-white px-6 py-10 text-center">
          <p className="font-display text-lg font-semibold text-brand-900">No hay cursos que coincidan</p>
          <p className="mt-1 text-sm text-brand-700">
            {query ? `Ningún curso coincide con «${search.trim()}».` : "Prueba con otro año o estado."}
          </p>
          {isFiltering && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setStatusFilter("all");
              }}
              className="focus-ring mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-brand-200 bg-white px-4 text-sm font-medium text-brand-800 hover:bg-brand-50"
            >
              <CloseIcon className="size-4" aria-hidden="true" />
              Quitar filtros
            </button>
          )}
        </div>
      )}

      {yearView.count > 0 && (
        <div className="space-y-8">
          {yearView.groups.map((group) => (
            <section key={group.id} aria-labelledby={group.label ? `year-${group.id}` : undefined}>
              {group.label && (
                <h2
                  id={`year-${group.id}`}
                  className="mb-3 flex items-baseline gap-2 font-display text-lg font-semibold text-brand-900"
                >
                  {group.label}
                  <span className="rounded-full bg-brand-100 px-2 py-0.5 font-sans text-xs font-semibold text-brand-800">
                    {group.courses.length} {group.courses.length === 1 ? "curso" : "cursos"}
                  </span>
                </h2>
              )}
              <SectionGroups courses={group.courses} headingLevel={group.label ? 3 : 2} />
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

// Dentro de cada año, los cursos se agrupan por sección (la parte del nombre
// después de " · "): así la sección se lee una vez como encabezado en vez de
// repetirse en cada tarjeta. Si no hay más de una sección, se muestra la grilla
// plana con la sección dentro de la tarjeta.
function SectionGroups({ courses, headingLevel }: { courses: Course[]; headingLevel: 2 | 3 }) {
  const sections = new Map<string, Course[]>();
  for (const course of courses) {
    const key = splitCourseName(course.name).subtitle ?? "";
    const list = sections.get(key);
    if (list) list.push(course);
    else sections.set(key, [course]);
  }
  if (sections.size <= 1) {
    return <CourseGrid courses={courses} showSection />;
  }
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <div className="space-y-5">
      {[...sections].map(([section, list]) => (
        <div key={section || "sin-seccion"}>
          <Heading className="mb-2 flex items-center gap-2 text-sm font-semibold text-brand-800">
            <span aria-hidden="true" className="h-4 w-1 rounded-full bg-accent-400" />
            {section || "Sin sección"}
            <span className="font-normal text-brand-600">· {list.length}</span>
          </Heading>
          <CourseGrid courses={list} showSection={!section} />
        </div>
      ))}
    </div>
  );
}

function CourseGrid({ courses, showSection }: { courses: Course[]; showSection: boolean }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
      {courses.map((course) => (
        <li key={course.id}>
          <CourseCard course={course} showSection={showSection} />
        </li>
      ))}
    </ul>
  );
}

function CourseCard({ course, showSection }: { course: Course; showSection: boolean }) {
  const { title, subtitle } = splitCourseName(course.name);
  const archived = course.status !== "active";
  const noTeacher = course.teacher_user_ids.length === 0;

  return (
    <Link
      to={`/courses/${course.id}`}
      className={`focus-ring group flex h-full flex-col rounded-2xl border bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${
        archived ? "border-slate-200 bg-slate-50/60" : "border-brand-100 hover:border-brand-300"
      }`}
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className={`flex size-11 shrink-0 items-center justify-center rounded-xl font-display text-lg font-bold transition-colors ${
            archived
              ? "bg-slate-200 text-slate-600"
              : "bg-brand-100 text-brand-800 group-hover:bg-accent-400 group-hover:text-brand-900"
          }`}
        >
          {title.charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 font-display font-semibold leading-snug text-brand-900" title={course.name ?? undefined}>
            {title}
          </p>
          {showSection && subtitle && <p className="mt-0.5 truncate text-sm text-brand-700">{subtitle}</p>}
        </div>
        {archived && (
          <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-inset ring-slate-200">
            Archivado
          </span>
        )}
      </div>

      <dl className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-brand-50 pt-3 text-sm text-brand-700">
        <div className="flex items-center gap-1.5">
          <dt className="sr-only">Vigencia</dt>
          <CalendarIcon className="size-4 shrink-0 text-brand-500" aria-hidden="true" />
          <dd>{formatCourseTerm(course.starts_on, course.ends_on)}</dd>
        </div>
        <div className="flex items-center gap-1.5">
          <dt className="sr-only">Modalidad</dt>
          <dd className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-800 ring-1 ring-inset ring-brand-100">
            {MODALITY_LABELS[course.modality] ?? course.modality}
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <dt className="sr-only">Docentes</dt>
          <dd className={noTeacher ? "font-medium text-amber-800" : undefined}>
            {formatTeacherCount(course.teacher_user_ids.length)}
          </dd>
        </div>
      </dl>

      <span className="mt-auto flex items-center gap-1 pt-4 text-sm font-semibold text-brand-700 group-hover:text-brand-900">
        Abrir curso
        <ChevronRightIcon
          className="size-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </span>
    </Link>
  );
}

function CourseGridSkeleton() {
  return (
    <div role="status" aria-label="Cargando cursos…">
      <ul aria-hidden="true" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {Array.from({ length: 6 }, (_, index) => (
          <li key={index} className="h-44 animate-pulse rounded-2xl border border-brand-100 bg-white p-5 motion-reduce:animate-none">
            <div className="flex gap-3">
              <div className="size-11 rounded-xl bg-brand-100" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-3/4 rounded bg-brand-100" />
                <div className="h-3 w-1/2 rounded bg-brand-50" />
              </div>
            </div>
            <div className="mt-6 h-3 w-2/3 rounded bg-brand-50" />
          </li>
        ))}
      </ul>
      <span className="sr-only">Cargando cursos…</span>
    </div>
  );
}
