import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { AdminIcon, type AdminIconName } from "../components/AdminIcon";
import { ChevronRightIcon } from "../components/icons";
import { MetricCard } from "../components/MetricCard";
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from "../components/States";
import { StatusBadge } from "../components/StatusBadge";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import { formatDateOnly } from "../lib/dates";
import type { AcademicYear, Course, GradeLevel, Section, Subject } from "../lib/types";
import { useSchoolPermissions } from "../lib/useSchoolPermissions";

function useCatalog<T>(resource: string) {
  const { activeSchoolId, me } = useAuth();
  return useQuery({
    queryKey: [resource, activeSchoolId, me?.id],
    queryFn: async ({ signal }) => (
      await apiClient.get<T[]>(`/${resource}`, { signal, params: { school_id: activeSchoolId } })
    ).data,
  });
}

export function AdminDashboardPage() {
  const { data, isLoading, error } = useSchoolPermissions();
  if (isLoading) return <LoadingState label="Cargando administración…" />;
  if (error) return <ErrorState error={error} />;
  if (!data?.permissions.includes("academics:manage")) {
    return <ForbiddenState message="Solo administración escolar o coordinación pueden ver este panel." />;
  }

  return <SchoolDashboard permissions={data.permissions} />;
}

function SchoolDashboard({ permissions }: { permissions: string[] }) {
  const { activeSchoolId, me } = useAuth();
  const school = me?.memberships.find((membership) => membership.school_id === activeSchoolId);
  const years = useCatalog<AcademicYear>("academic-years");
  const grades = useCatalog<GradeLevel>("grade-levels");
  const subjects = useCatalog<Subject>("subjects");
  const sections = useCatalog<Section>("sections");
  const courses = useCatalog<Course>("courses");
  const canEnroll = permissions.includes("enrollment:manage");

  const metrics = [
    { label: "Años académicos", tab: "years", icon: "calendar", query: years },
    { label: "Grados", tab: "grades", icon: "grades", query: grades },
    { label: "Materias", tab: "subjects", icon: "book", query: subjects },
    { label: "Secciones", tab: "sections", icon: "sections", query: sections },
    { label: "Cursos", tab: "courses", icon: "courses", query: courses },
  ] as const;

  return (
    <div className="min-w-0 space-y-6">
      <header className="relative isolate overflow-hidden rounded-2xl bg-brand-900 text-white">
        <div aria-hidden="true" className="absolute inset-y-0 right-0 hidden w-[52%] sm:block">
          <img src="/img/comunidad-linares.webp" alt="" className="size-full object-cover object-center" />
          <div className="absolute inset-0 bg-linear-to-r from-brand-900 via-brand-900/45 to-brand-900/10" />
        </div>
        <div className="relative px-5 py-6 sm:w-3/5 sm:px-7 sm:py-7">
          {school && (
            <p className="mb-2 flex items-center gap-2 text-sm font-medium text-brand-100">
              <span aria-hidden="true" className="h-0.5 w-6 shrink-0 rounded-full bg-accent-400" />
              <span className="wrap-anywhere">{school.school_name}</span>
            </p>
          )}
          <h1 className="font-display text-[1.75rem] leading-tight font-bold tracking-tight sm:text-[2rem]">
            Administración
          </h1>
          <p className="mt-1.5 text-sm leading-6 text-brand-100">
            Consulta el catálogo y organiza la gestión académica del colegio.
          </p>
          <Link
            to={canEnroll ? "/admin/academics?tab=enrollments" : "/admin/academics"}
            className="focus-ring mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg bg-white px-4 text-sm font-semibold text-brand-900 hover:bg-brand-50"
          >
            <AdminIcon name={canEnroll ? "enrollment" : "academics"} className="size-4" />
            {canEnroll ? "Gestionar inscripciones" : "Gestionar academia"}
            <ChevronRightIcon className="size-4" />
          </Link>
        </div>
      </header>

      <section aria-labelledby="catalog-title">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="catalog-title" className="font-display text-xl font-semibold text-brand-900">Catálogo académico</h2>
          <span className="text-sm text-slate-600">Todos los años</span>
        </div>
        <div className="grid gap-2 md:grid-cols-3 md:gap-3 xl:grid-cols-5">
          {metrics.map(({ label, tab, icon, query }) => (
            <MetricCard
              key={tab}
              label={label}
              icon={<AdminIcon name={icon} className="size-5" />}
              value={query.data?.length}
              isLoading={query.isLoading}
              isError={query.isError}
              href={`/admin/academics?tab=${tab}`}
            />
          ))}
        </div>
      </section>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-labelledby="years-title" className="min-w-0 rounded-2xl border border-brand-100 bg-white p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3">
            <h2 id="years-title" className="font-display text-xl font-semibold">Años académicos</h2>
            <Link to="/admin/academics?tab=years" aria-label="Ver todos los años académicos"
              className="focus-ring inline-flex min-h-11 items-center gap-1 rounded text-sm font-medium text-brand-700 hover:underline">
              Ver todos <ChevronRightIcon />
            </Link>
          </div>
          <AcademicYearList years={years} />
        </section>
        <section aria-labelledby="tasks-title" className="min-w-0 rounded-2xl border border-brand-100 bg-white p-4 sm:p-5">
          <h2 id="tasks-title" className="mb-3 flex min-h-11 items-center font-display text-xl font-semibold">Accesos rápidos</h2>
          <ul className="divide-y divide-slate-100">
            <TaskLink title="Períodos de evaluación" detail="Fechas de inicio y cierre por año." icon="period" to="/admin/academics?tab=periods" />
            <TaskLink title={canEnroll ? "Matrícula masiva y cierre" : "Cierre de año académico"}
              detail={canEnroll ? "Matrículas por grupo y cierre del ciclo." : "Revisión y cierre del ciclo escolar."}
              icon="enrollment" to="/admin/academics?tab=enrollment-batch" />
            {permissions.includes("users:manage") && (
              <TaskLink title="Usuarios" detail="Cuentas y accesos al aula virtual." icon="users" to="/admin/users" />
            )}
          </ul>
        </section>
      </div>
    </div>
  );
}

function AcademicYearList({ years }: { years: UseQueryResult<AcademicYear[]> }) {
  if (years.isLoading) return <LoadingState label="Cargando años académicos…" />;
  if (years.isError) return <ErrorState error={years.error} />;
  if (!years.data?.length) {
    return (
      <EmptyState
        title="Aún no hay años académicos"
        description="Abre el catálogo de años académicos para registrar el primero."
      />
    );
  }

  const recentYears = [...years.data]
    .sort((a, b) => b.starts_on.localeCompare(a.starts_on) || a.label.localeCompare(b.label))
    .slice(0, 3);

  return (
    <ul className="divide-y divide-slate-100">
      {recentYears.map((year) => (
        <li key={year.id}>
          <Link to={`/admin/academics?tab=years&anio=${encodeURIComponent(year.id)}`}
            className="focus-ring group flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg py-3 hover:bg-brand-50/70">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700">
              <AdminIcon name="calendar" className="size-5" />
            </span>
            <span className="min-w-32 flex-1">
              <span className="block font-semibold wrap-anywhere text-brand-900 group-hover:underline">{year.label}</span>
              <span className="block text-xs leading-5 text-slate-600">{formatDateOnly(year.starts_on)} – {formatDateOnly(year.ends_on)}</span>
            </span>
            <StatusBadge status={year.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function TaskLink({ title, detail, icon, to }: {
  title: string; detail: string; icon: AdminIconName; to: string;
}) {
  return (
    <li>
      <Link to={to} className="focus-ring group flex items-center gap-3 rounded-lg py-3 hover:bg-brand-50/70">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700">
          <AdminIcon name={icon} className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-brand-900 group-hover:underline">{title}</span>
          <span className="block text-xs leading-5 text-slate-600">{detail}</span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-brand-700" />
      </Link>
    </li>
  );
}
