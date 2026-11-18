import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { apiClient } from "../lib/apiClient";
import type { AcademicYear, Course, Permissions, StudentProfile, Teacher } from "../lib/types";
import { ErrorState, LoadingState } from "../components/States";
import { StatusBadge } from "../components/StatusBadge";
import { useAuth } from "../context/AuthContext";
import { MetricCard } from "../components/MetricCard";
import { roleLabel } from "../lib/roles";

// Las mismas query keys que AdminDashboardPage.tsx / AcademicsAdminPage.tsx y
// AdminUsersPage.tsx: la caché de React Query se comparte al navegar entre esta
// pantalla y esas, sin pedir el dato dos veces.
export function HomePage() {
  const { me, activeSchoolId } = useAuth();
  const roles = me?.memberships.find((m) => m.school_id === activeSchoolId)?.roles ?? [];
  const {
    data: permissions,
    isLoading: isLoadingPermissions,
    error: permissionsError,
  } = useQuery<Permissions>({
    queryKey: ["me", "permissions"],
    queryFn: async () => (await apiClient.get("/me/permissions")).data,
  });

  // "Año académico activo" y "cursos activos" usan course:read, que tienen los 6
  // roles (sección 6 del catálogo de permisos); matrícula y docentes son
  // conteos de todo el colegio y solo tienen sentido (y permiso) para quien
  // administra la academia (school_admin/coordinator).
  const canSeeEnrollment = permissions?.permissions.includes("enrollment:manage") ?? false;
  const canSeeTeacherCount = permissions?.permissions.includes("academics:manage") ?? false;

  const years = useQuery<AcademicYear[]>({
    queryKey: ["academic-years"],
    queryFn: async () => (await apiClient.get("/academic-years")).data,
    enabled: !isLoadingPermissions && !permissionsError,
  });
  // `/courses` ya viene filtrado por rol en el backend (sección 6: admin/coordinación
  // ven todo el colegio, docente sus cursos asignados, alumno/tutor los suyos), así
  // que "cursos activos" refleja el alcance de cada quien, no un total forzado.
  const courses = useQuery<Course[]>({
    queryKey: ["courses"],
    queryFn: async () => (await apiClient.get("/courses")).data,
    enabled: !isLoadingPermissions && !permissionsError,
  });
  const students = useQuery<StudentProfile[]>({
    queryKey: ["students"],
    queryFn: async () => (await apiClient.get("/students")).data,
    enabled: canSeeEnrollment,
  });
  const teachers = useQuery<Teacher[]>({
    queryKey: ["teachers"],
    queryFn: async () => (await apiClient.get("/teachers")).data,
    enabled: canSeeTeacherCount,
  });

  if (isLoadingPermissions) return <LoadingState />;
  if (permissionsError) return <ErrorState error={permissionsError} />;

  const activeYear = years.data?.find((year) => year.status === "active");
  const activeCourses = courses.data?.filter((course) => course.status === "active") ?? [];
  const activeCoursesCount = courses.data ? activeCourses.length : undefined;
  const visibleCourses = activeCourses.slice(0, 4);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-brand-900">Hola, {me?.display_name}</h1>
        {roles.length > 0 && (
          <p className="text-sm text-brand-700">
            {roles.length === 1 ? "Tu rol en este colegio" : "Tus roles en este colegio"}:{" "}
            {roles.map(roleLabel).join(", ")}.
          </p>
        )}
      </div>

      <div className="rounded-xl border border-brand-100 bg-white p-4 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-brand-700">
          Año académico activo
        </p>
        <p className="mt-1 text-2xl font-bold text-brand-900">
          {years.isLoading ? (
            <span className="block h-8 w-24 animate-pulse rounded bg-brand-100" aria-hidden="true" />
          ) : years.isError ? (
            <span className="text-base font-medium text-slate-400">No disponible</span>
          ) : (
            (activeYear?.label ?? "Sin año activo")
          )}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <MetricCard
          label="Cursos activos"
          value={activeCoursesCount}
          isLoading={courses.isLoading}
          isError={courses.isError}
          href="/courses"
        />
        {canSeeEnrollment && (
          <MetricCard
            label="Estudiantes matriculados"
            value={students.data?.length}
            isLoading={students.isLoading}
            isError={students.isError}
            href="/admin/academics?tab=enrollments"
          />
        )}
        {canSeeTeacherCount && (
          <MetricCard
            label="Docentes"
            value={teachers.data?.length}
            isLoading={teachers.isLoading}
            isError={teachers.isError}
            href="/admin/users"
          />
        )}
      </div>

      {visibleCourses.length > 0 && (
        <div className="rounded-xl border border-brand-100 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-brand-900">Tus cursos</h2>
            {activeCourses.length > visibleCourses.length && (
              <Link to="/courses" className="focus-ring text-sm text-brand-600 hover:underline">
                Ver todos ({activeCourses.length})
              </Link>
            )}
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {visibleCourses.map((course) => (
              <li key={course.id}>
                <Link
                  to={`/courses/${course.id}`}
                  className="focus-ring flex items-center justify-between gap-2 rounded-lg border border-brand-50 px-3 py-2 text-sm hover:border-brand-200 hover:bg-brand-50"
                >
                  <span className="truncate font-medium text-brand-900">
                    {course.name ?? "Curso sin nombre asignado"}
                  </span>
                  <StatusBadge status={course.status} />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
