import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { apiClient } from "../lib/apiClient";
import type { AcademicYear, Course } from "../lib/types";
import { EmptyState, ErrorState, LoadingState } from "../components/States";
import { StatusBadge } from "../components/StatusBadge";
import { useAuth } from "../context/AuthContext";
import { CourseYearControls, useCourseYears } from "../components/CourseYearControls";
import { formatDateOnly } from "../lib/dates";

// starts_on/ends_on llegan como fechas ISO (YYYY-MM-DD); se muestran como rango
// corto en dd/mm/yyyy para que la tarjeta comunique vigencia sin abrir el detalle.
function formatCourseTerm(startsOn: string, endsOn: string): string {
  return `${formatDateOnly(startsOn)} – ${formatDateOnly(endsOn)}`;
}

function formatTeacherCount(count: number): string {
  if (count === 0) return "Sin docente asignado";
  return count === 1 ? "1 docente" : `${count} docentes`;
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
  const yearView = useCourseYears(data ?? [], years.data, canOrganize && years.isSuccess);

  if (isLoading) return <LoadingState label="Cargando cursos…" />;
  if (error) return <ErrorState error={error} />;
  return (
    <div>
      <div className="mb-6">
        <h1 className="font-display text-2xl font-bold text-brand-900">Cursos</h1>
        <p className="mt-1 text-sm text-brand-600">
          {yearView.count === 1 ? "1 curso visible" : `${yearView.count} cursos visibles`}
        </p>
      </div>
      {canOrganize && (
        <div className="mb-5">
          {years.isLoading && <LoadingState label="Cargando años académicos…" />}
          {years.isError && <ErrorState error={years.error} />}
          {years.data && <CourseYearControls state={yearView} />}
        </div>
      )}
      {yearView.count === 0 ? (
        <EmptyState title={yearView.yearId ? "No hay cursos en este año académico" : "No hay cursos visibles"} />
      ) : (
        <div className="space-y-6">
          {yearView.groups.map((group) => (
            <section key={group.id}>
              {group.label && (
                <h2 className="mb-3 font-display text-lg font-semibold text-brand-900">
                  {group.label} <span className="text-sm font-normal text-slate-600">· {group.courses.length}</span>
                </h2>
              )}
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {group.courses.map((course) => {
                  const name = course.name ?? "Curso sin nombre asignado";
                  return (
                    <li key={course.id}>
                      <Link
                        to={`/courses/${course.id}`}
                        className="focus-ring group block h-full rounded-2xl border border-brand-100 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md"
                      >
                        <div className="flex items-start gap-3">
                          <span
                            aria-hidden="true"
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-100 font-display text-lg font-bold text-brand-700 transition-colors group-hover:bg-accent-400 group-hover:text-brand-900"
                          >
                            {name.charAt(0).toUpperCase()}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-display font-semibold text-brand-900">{name}</p>
                            <div className="mt-1">
                              <StatusBadge status={course.status} />
                            </div>
                          </div>
                        </div>
                        <div className="mt-4 flex items-center gap-3 border-t border-brand-50 pt-3 text-sm text-brand-600">
                          <span>{formatCourseTerm(course.starts_on, course.ends_on)}</span>
                          <span aria-hidden="true" className="h-3 w-px bg-brand-200" />
                          <span>{formatTeacherCount(course.teacher_user_ids.length)}</span>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
