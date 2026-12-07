import { useId, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../lib/apiClient";
import { formatDateOnly } from "../lib/dates";
import type {
  AcademicYear,
  EnrollmentRecord,
  GuardianLink,
  GuardianProfile,
  Permissions,
  Section,
  StudentLoginCreateResult,
  StudentProfile,
  UserCreateResult,
  UserListItem,
} from "../lib/types";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from "../components/States";
import { StatusBadge } from "../components/StatusBadge";
import { CloseIcon, PlusIcon, UploadIcon } from "../components/icons";
import { StudentAvatar } from "../components/StudentAvatar";
import { DatePicker } from "../components/DatePicker";
import { CopyButton } from "../components/CopyButton";
import { useAdmissionCatalog } from "../lib/useAdmissionCatalog";

const inputClass =
  "focus-ring block min-h-10 w-full rounded-lg border border-brand-200 bg-white px-3 py-2 text-sm text-brand-900 shadow-xs hover:border-brand-300 disabled:bg-brand-50 aria-invalid:border-red-400";
const primaryBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-brand-800 px-4 text-sm font-semibold text-white shadow-sm hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-50";
const secondaryBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-brand-200 bg-white px-4 text-sm font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50";
const dangerBtn =
  "focus-ring inline-flex min-h-9 items-center justify-center rounded-full bg-red-600 px-3 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60";
const th = "px-4 py-2.5 text-left text-xs font-semibold text-brand-900";
const td = "px-4 py-2.5 text-sm text-brand-800";

function Card({ title, description, children, action }: {
  title: string; description?: string; children: ReactNode; action?: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-brand-100 bg-white shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-brand-100 px-4 py-3 sm:px-5">
        <div>
          <h3 id={id} className="font-display text-base font-semibold text-brand-900">{title}</h3>
          {description && <p className="text-xs text-brand-700">{description}</p>}
        </div>
        {action}
      </header>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

function Field({ label, htmlFor, error, hint, children }: {
  label: string; htmlFor?: string; error?: string; hint?: string; children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-brand-900">{label}</label>
      {children}
      {hint && !error && <p className="mt-1 text-xs text-brand-600">{hint}</p>}
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

// Gestión de alumnos (Administración > Alumnos): antes esto estaba repartido en
// piezas sueltas (POST /users para la cuenta, POST /students solo con número de
// alumno, nada para nombre/fecha de nacimiento/foto/tutores). Esta pantalla reúne
// todo el expediente en un solo lugar — lista + ficha, igual patrón que
// AdminUsersPage.tsx (tabla) + AcademicsAdminPage.tsx (Card/Field).
export function StudentsAdminPage() {
  const { data: permissions, isLoading, error } = useQuery<Permissions>({
    queryKey: ["me", "permissions"],
    queryFn: async () => (await apiClient.get("/me/permissions")).data,
  });

  if (isLoading) return <LoadingState label="Cargando…" />;
  if (error) return <ErrorState error={error} />;
  if (!permissions?.permissions.includes("enrollment:manage")) {
    return <ForbiddenState message="Solo administración o coordinación puede gestionar alumnos." />;
  }
  return <StudentsAdminContent canManageUsers={permissions.permissions.includes("users:manage")} />;
}

const createStudentSchema = z.object({
  student_number: z.string().min(1, "Requerido."),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  birth_date: z.string().optional(),
});
type CreateStudentForm = z.infer<typeof createStudentSchema>;

type AccountFilter = "all" | "without";

function StudentsAdminContent({ canManageUsers }: { canManageUsers: boolean }) {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("selected");
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState("");
  const [accountFilter, setAccountFilter] = useState<AccountFilter>("all");
  const detailRef = useRef<HTMLDivElement>(null);
  const ids = { number: useId(), first: useId(), last: useId(), birth: useId(), search: useId() };

  const students = useQuery<StudentProfile[]>({
    queryKey: ["students"],
    queryFn: async () => (await apiClient.get("/students")).data,
  });

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isSubmitting },
  } = useForm<CreateStudentForm>({ resolver: zodResolver(createStudentSchema) });

  function select(id: string) {
    setSearchParams({ selected: id }, { replace: true });
    // En pantallas angostas la ficha queda debajo de la lista: se lleva a la vista.
    if (window.matchMedia("(max-width: 1023px)").matches) {
      requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    }
  }

  const createMutation = useMutation({
    mutationFn: async (values: CreateStudentForm) =>
      (
        await apiClient.post<StudentProfile>("/students", {
          student_number: values.student_number,
          first_name: values.first_name || null,
          last_name: values.last_name || null,
          birth_date: values.birth_date || null,
        })
      ).data,
    onSuccess: (profile) => {
      queryClient.invalidateQueries({ queryKey: ["students"] });
      reset();
      setShowCreate(false);
      setSearch("");
      setAccountFilter("all");
      select(profile.id);
    },
  });

  const selected = students.data?.find((s) => s.id === selectedId) ?? null;
  const sorted = [...(students.data ?? [])].sort((a, b) =>
    (a.display_name ?? "￿").localeCompare(b.display_name ?? "￿", "es") ||
    a.student_number.localeCompare(b.student_number, "es", { numeric: true }),
  );
  const term = normalize(search.trim());
  const withoutAccount = sorted.filter((s) => !s.user_id).length;
  const visible = sorted.filter((student) => {
    if (accountFilter === "without" && student.user_id) return false;
    return !term || normalize(`${student.display_name ?? ""} ${student.student_number}`).includes(term);
  });

  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs items={[{ label: "Administración", to: "/admin" }, { label: "Alumnos" }]} />
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="max-w-2xl">
            <h1 className="font-display text-2xl font-bold text-brand-900">Alumnos</h1>
            <p className="mt-1 text-sm text-brand-700">
              Expediente de cada alumno: datos personales, fotografía, cuenta de acceso, tutores y
              matrículas.
            </p>
          </div>
          {!showCreate && (
            <button type="button" onClick={() => setShowCreate(true)} className={primaryBtn}>
              <PlusIcon className="size-4" />
              Nuevo alumno
            </button>
          )}
        </div>
      </div>

      {showCreate && (
        <section aria-labelledby="create-student-heading" className="rounded-2xl border border-brand-200 bg-white shadow-sm">
          <header className="flex items-center justify-between gap-2 border-b border-brand-100 px-4 py-3 sm:px-5">
            <div>
              <h2 id="create-student-heading" className="font-display text-base font-semibold text-brand-900">Nuevo alumno</h2>
              <p className="text-xs text-brand-700">Solo el número de alumno es obligatorio; el resto puedes completarlo después.</p>
            </div>
            <button type="button" aria-label="Cerrar formulario" onClick={() => { setShowCreate(false); reset(); createMutation.reset(); }}
              className="focus-ring grid size-9 place-items-center rounded-full text-brand-700 hover:bg-brand-50">
              <CloseIcon className="size-4" />
            </button>
          </header>
          <form
            onSubmit={handleSubmit((values) => createMutation.mutate(values))}
            className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-4"
            noValidate
          >
            <Field label="Número de alumno *" htmlFor={ids.number} error={errors.student_number?.message}>
              <input id={ids.number} className={inputClass} autoFocus autoComplete="off"
                aria-invalid={errors.student_number ? true : undefined} {...register("student_number")} />
            </Field>
            <Field label="Nombres" htmlFor={ids.first}>
              <input id={ids.first} className={inputClass} autoComplete="off" {...register("first_name")} />
            </Field>
            <Field label="Apellidos" htmlFor={ids.last}>
              <input id={ids.last} className={inputClass} autoComplete="off" {...register("last_name")} />
            </Field>
            <Field label="Fecha de nacimiento" htmlFor={ids.birth}>
              <Controller
                control={control}
                name="birth_date"
                render={({ field }) => (
                  <DatePicker
                    id={ids.birth}
                    value={field.value ?? ""}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    className={inputClass}
                  />
                )}
              />
            </Field>
            {createMutation.isError && (
              <div className="col-span-full"><ErrorState error={createMutation.error} /></div>
            )}
            <div className="col-span-full flex flex-wrap justify-end gap-2 border-t border-brand-100 pt-4">
              <button type="button" className={secondaryBtn} onClick={() => { setShowCreate(false); reset(); createMutation.reset(); }}>
                Cancelar
              </button>
              <button type="submit" disabled={isSubmitting || createMutation.isPending} className={primaryBtn}>
                {createMutation.isPending ? "Creando…" : "Crear alumno"}
              </button>
            </div>
          </form>
        </section>
      )}

      {students.isLoading && <LoadingState label="Cargando alumnos…" />}
      {students.error && <ErrorState error={students.error} />}
      {students.data && students.data.length === 0 && (
        <EmptyState title="Todavía no hay alumnos" description="Crea el primero con «Nuevo alumno»." />
      )}

      {students.data && students.data.length > 0 && (
        <div className="grid items-start gap-6 lg:grid-cols-[20rem_1fr]">
          <aside aria-label="Lista de alumnos"
            className="overflow-hidden rounded-2xl border border-brand-100 bg-white shadow-sm lg:sticky lg:top-4">
            <div className="space-y-3 border-b border-brand-100 p-3">
              <div className="relative">
                <label htmlFor={ids.search} className="sr-only">Buscar alumno</label>
                <input id={ids.search} type="search" value={search} onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar por nombre o matrícula" className={`${inputClass} pr-9`} />
                {search && (
                  <button type="button" aria-label="Limpiar búsqueda" onClick={() => setSearch("")}
                    className="focus-ring absolute inset-y-0 right-1 my-auto grid size-8 place-items-center rounded-full text-brand-600 hover:bg-brand-50">
                    <CloseIcon className="size-4" />
                  </button>
                )}
              </div>
              <div className="flex items-center justify-between gap-2">
                <div role="group" aria-label="Filtrar alumnos" className="inline-flex gap-1 rounded-full border border-brand-100 bg-brand-50/60 p-0.5">
                  {([["all", "Todos", sorted.length], ["without", "Sin cuenta", withoutAccount]] as const).map(([key, label, count]) => (
                    <button key={key} type="button" aria-pressed={accountFilter === key} onClick={() => setAccountFilter(key)}
                      className={`focus-ring inline-flex min-h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium ${
                        accountFilter === key ? "bg-brand-800 text-white" : "text-brand-700 hover:bg-white"
                      }`}>
                      {label}<span className="tabular-nums opacity-80">{count}</span>
                    </button>
                  ))}
                </div>
                <span className="text-xs text-brand-600 tabular-nums" role="status">{visible.length} de {sorted.length}</span>
              </div>
            </div>
            {visible.length === 0 ? (
              <p className="p-4 text-center text-sm text-brand-700">Ningún alumno coincide con la búsqueda.</p>
            ) : (
              <ul className="max-h-[28rem] divide-y divide-brand-50 overflow-y-auto lg:max-h-[calc(100vh-14rem)]">
                {visible.map((student) => {
                  const name = student.display_name ?? "Sin nombre registrado";
                  const isSelected = student.id === selectedId;
                  return (
                    <li key={student.id}>
                      <button
                        type="button"
                        onClick={() => select(student.id)}
                        aria-current={isSelected ? "true" : undefined}
                        className={`focus-ring flex w-full items-center gap-3 px-3 py-2.5 text-left ${
                          isSelected ? "bg-brand-50 shadow-[inset_3px_0_0_var(--color-brand-700)]" : "hover:bg-brand-50/60"
                        }`}
                      >
                        <StudentAvatar photoFileId={student.photo_file_id} name={name} size="h-10 w-10" />
                        <span className="min-w-0 flex-1">
                          <span className={`block truncate text-sm font-medium ${student.display_name ? "text-brand-900" : "italic text-brand-600"}`} title={name}>
                            {name}
                          </span>
                          <span className="block truncate text-xs text-brand-600 tabular-nums">Matrícula {student.student_number}</span>
                          {student.track_code && (
                            <span className="block truncate text-xs text-slate-600" title={trackSummary(student)}>
                              {trackSummary(student)}
                            </span>
                          )}
                        </span>
                        {!student.user_id && (
                          <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">Sin cuenta</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>

          <div ref={detailRef} className="min-w-0 scroll-mt-4">
            {selected ? (
              <StudentDetailPanel key={selected.id} student={selected} canManageUsers={canManageUsers} />
            ) : (
              <div className="grid min-h-64 place-items-center rounded-2xl border border-dashed border-brand-200 bg-white/60 p-8 text-center">
                <div>
                  <p className="font-display font-semibold text-brand-900">Selecciona un alumno</p>
                  <p className="mt-1 text-sm text-brand-700">Elige un alumno de la lista para ver y editar su expediente.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const personalDataSchema = z.object({
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  birth_date: z.string().optional(),
});
type PersonalDataForm = z.infer<typeof personalDataSchema>;

function StudentDetailPanel({
  student,
  canManageUsers,
}: {
  student: StudentProfile;
  canManageUsers: boolean;
}) {
  const queryClient = useQueryClient();
  const ids = { first: useId(), last: useId(), birth: useId() };

  const {
    register,
    reset,
    handleSubmit,
    control,
    formState: { isDirty },
  } = useForm<PersonalDataForm>({
    resolver: zodResolver(personalDataSchema),
    defaultValues: {
      first_name: student.first_name ?? "",
      last_name: student.last_name ?? "",
      birth_date: student.birth_date ?? "",
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (values: PersonalDataForm) =>
      (
        await apiClient.patch<StudentProfile>(`/students/${student.id}`, {
          first_name: values.first_name || null,
          last_name: values.last_name || null,
          birth_date: values.birth_date || null,
        })
      ).data,
    onSuccess: (_, saved) => {
      reset(saved);
      return queryClient.invalidateQueries({ queryKey: ["students"] });
    },
  });

  const name = student.display_name ?? "Sin nombre registrado";

  return (
    <div className="space-y-4">
      <StudentHeader student={student} name={name} />

      <Card title="Datos personales">
        <form
          onSubmit={handleSubmit((values) => updateMutation.mutate(values))}
          aria-busy={updateMutation.isPending}
          noValidate
        >
          <fieldset disabled={updateMutation.isPending} className="grid min-w-0 gap-4 sm:grid-cols-3">
            <Field label="Nombres" htmlFor={ids.first}>
              <input id={ids.first} className={inputClass} {...register("first_name")} />
            </Field>
            <Field label="Apellidos" htmlFor={ids.last}>
              <input id={ids.last} className={inputClass} {...register("last_name")} />
            </Field>
            <Field label="Fecha de nacimiento" htmlFor={ids.birth}>
              <Controller
                control={control}
                name="birth_date"
                render={({ field }) => (
                  <DatePicker
                    id={ids.birth}
                    value={field.value ?? ""}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    className={inputClass}
                  />
                )}
              />
            </Field>
            <div className="col-span-full flex flex-wrap items-center justify-end gap-2">
              {updateMutation.isSuccess && !isDirty && (
                <span role="status" className="mr-auto text-sm font-medium text-emerald-700">Cambios guardados.</span>
              )}
              {isDirty && (
                <button type="button" className={secondaryBtn} onClick={() => reset()}>Descartar cambios</button>
              )}
              <button type="submit" disabled={!isDirty || updateMutation.isPending} className={primaryBtn}>
                {updateMutation.isPending ? "Guardando…" : "Guardar cambios"}
              </button>
            </div>
          </fieldset>
        </form>
        {updateMutation.isError && <div className="mt-3"><ErrorState error={updateMutation.error} /></div>}
      </Card>

      <StudentTrackCard student={student} />
      {canManageUsers && <StudentAccountCard student={student} />}
      <StudentGuardiansCard student={student} />
      <StudentHistoryCard student={student} />
    </div>
  );
}

/** "Técnico Vocacional · Salud y Bienestar Social": la opción es lo que distingue,
 * así que va completa; del tipo solo se quita el "Bachillerato" repetido. */
function trackSummary(student: StudentProfile): string {
  const track = (student.track_name ?? student.track_code ?? "").replace(/^Bachillerato\s+/i, "");
  return student.program_name ? `${track} · ${student.program_name}` : track;
}

// Bachillerato que cursa: viene de la ficha de matrícula al aprobarla, y se puede
// corregir aquí (p. ej. si cambia de especialidad). Usa el mismo catálogo que
// Administración > Matrícula > Bachilleratos.
function StudentTrackCard({ student }: { student: StudentProfile }) {
  const queryClient = useQueryClient();
  const catalog = useAdmissionCatalog();
  const ids = { track: useId(), program: useId() };
  const [track, setTrack] = useState(student.track_code ?? "");
  const [program, setProgram] = useState(student.program_code ?? "");

  const save = useMutation({
    mutationFn: async () =>
      (
        await apiClient.patch<StudentProfile>(`/students/${student.id}`, {
          track_code: track || null,
          program_code: program || null,
        })
      ).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["students"] }),
  });

  // Se ofrece lo activo más lo que el alumno ya tiene, aunque se haya desactivado
  // después (si no, el select no podría mostrar su valor actual).
  const tracks = (catalog.data ?? []).filter((item) => item.active !== false || item.code === student.track_code);
  const selectedTrack = tracks.find((item) => item.code === track);
  const programs = (selectedTrack?.programs ?? []).filter(
    (item) => item.active !== false || item.code === student.program_code,
  );
  const needsProgram = Boolean(selectedTrack?.option_label);
  const dirty = track !== (student.track_code ?? "") || program !== (student.program_code ?? "");
  const missingProgram = needsProgram && !program;

  return (
    <Card
      title="Bachillerato"
      description="Tipo de bachillerato y diplomado o especialidad que cursa. Se llena al aprobar su matrícula."
    >
      {catalog.isLoading && <LoadingState />}
      {catalog.error && <ErrorState error={catalog.error} />}
      {catalog.data && (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (dirty && !missingProgram && !save.isPending) save.mutate();
          }}
        >
          <fieldset disabled={save.isPending} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <Field label="Tipo de bachillerato" htmlFor={ids.track}>
              <select
                id={ids.track}
                className={inputClass}
                value={track}
                onChange={(event) => {
                  setTrack(event.target.value);
                  setProgram("");
                  save.reset();
                }}
              >
                <option value="">Sin asignar</option>
                {tracks.map((item) => (
                  <option key={item.code} value={item.code}>{item.name}</option>
                ))}
              </select>
            </Field>
            {needsProgram && (
              <Field
                label={selectedTrack?.option_label ?? "Opción"}
                htmlFor={ids.program}
                error={missingProgram && dirty ? `Seleccione ${selectedTrack?.option_label?.toLowerCase() ?? "una opción"}.` : undefined}
              >
                <select
                  id={ids.program}
                  className={inputClass}
                  value={program}
                  aria-invalid={missingProgram && dirty ? true : undefined}
                  onChange={(event) => {
                    setProgram(event.target.value);
                    save.reset();
                  }}
                >
                  <option value="">Seleccione…</option>
                  {programs.map((item) => (
                    <option key={item.code} value={item.code}>{item.name}</option>
                  ))}
                </select>
              </Field>
            )}
            <div className="col-span-full flex flex-wrap items-center justify-end gap-2">
              {save.isSuccess && !dirty && (
                <span role="status" className="mr-auto text-sm font-medium text-emerald-700">Cambios guardados.</span>
              )}
              {dirty && (
                <button
                  type="button"
                  className={secondaryBtn}
                  onClick={() => {
                    setTrack(student.track_code ?? "");
                    setProgram(student.program_code ?? "");
                  }}
                >
                  Descartar cambios
                </button>
              )}
              <button type="submit" disabled={!dirty || missingProgram || save.isPending} className={primaryBtn}>
                {save.isPending ? "Guardando…" : "Guardar bachillerato"}
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {save.isError && <div className="mt-3"><ErrorState error={save.error} /></div>}
    </Card>
  );
}

// Encabezado de la ficha: identidad del alumno + foto (antes era una tarjeta
// aparte solo para la fotografía).
function StudentHeader({ student, name }: { student: StudentProfile; name: string }) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedName, setSelectedName] = useState<string | null>(null);

  const uploadMutation = useMutation({
    mutationFn: async (file: globalThis.File) => {
      const formData = new FormData();
      formData.append("upload", file);
      return (await apiClient.post(`/students/${student.id}/photo`, formData)).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["students"] });
      queryClient.invalidateQueries({ queryKey: ["students", "photo-url"] });
      if (inputRef.current) inputRef.current.value = "";
      setSelectedName(null);
    },
  });

  function onFileSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      setSelectedName(file.name);
      uploadMutation.mutate(file);
    }
  }

  const age = student.birth_date ? ageFrom(student.birth_date) : null;

  return (
    <section aria-labelledby="student-name" className="rounded-2xl border border-brand-100 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <StudentAvatar photoFileId={student.photo_file_id} name={student.display_name ?? student.student_number} size="h-20 w-20" />
        <div className="min-w-0 flex-1">
          <h2 id="student-name" className={`font-display text-xl font-semibold ${student.display_name ? "text-brand-900" : "italic text-brand-600"}`}>
            {name}
          </h2>
          <p className="mt-0.5 text-sm text-brand-700 tabular-nums">
            Matrícula {student.student_number}
            {student.birth_date && <> · Nació el {formatDateOnly(student.birth_date)}{age !== null && ` (${age} años)`}</>}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {student.user_id ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />Con cuenta de acceso
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-inset ring-slate-200">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-slate-400" />Sin cuenta de acceso
              </span>
            )}
            {!student.photo_file_id && (
              <span className="inline-flex items-center rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700 ring-1 ring-inset ring-brand-100">
                Sin fotografía
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={uploadMutation.isPending}
            className={secondaryBtn}
          >
            <UploadIcon className="size-4" />
            {uploadMutation.isPending ? "Subiendo…" : student.photo_file_id ? "Cambiar foto" : "Subir foto"}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={onFileSelected}
            disabled={uploadMutation.isPending}
            className="hidden"
          />
          <p className="max-w-[14rem] truncate text-xs text-brand-600" title={selectedName ?? undefined}>
            {uploadMutation.isPending && selectedName ? selectedName : "PNG, JPG o WebP"}
          </p>
        </div>
      </div>
      {uploadMutation.isError && <div className="mt-3"><ErrorState error={uploadMutation.error} /></div>}
    </section>
  );
}

function ageFrom(birthDate: string): number | null {
  const [year, month, day] = birthDate.split("-").map(Number);
  if (!year || !month || !day) return null;
  const today = new Date();
  let age = today.getFullYear() - year;
  if (today.getMonth() + 1 < month || (today.getMonth() + 1 === month && today.getDate() < day)) age -= 1;
  return age >= 0 && age < 120 ? age : null;
}

function StudentAccountCard({ student }: { student: StudentProfile }) {
  const queryClient = useQueryClient();
  const [linkUserId, setLinkUserId] = useState("");
  const [handleInput, setHandleInput] = useState("");
  const [createUsername, setCreateUsername] = useState("");
  const [createEmail, setCreateEmail] = useState("");
  const [createDisplayName, setCreateDisplayName] = useState("");
  const [createdResult, setCreatedResult] = useState<UserCreateResult | null>(null);
  const [mode, setMode] = useState<"create" | "link">("create");
  const ids = { handle: useId(), username: useId(), name: useId(), email: useId(), link: useId() };

  const users = useQuery<UserListItem[]>({
    queryKey: ["users"],
    queryFn: async () => (await apiClient.get("/users")).data,
  });
  const studentUsersWithoutProfile = useQuery<UserListItem[]>({
    queryKey: ["users", { role: "student" }],
    queryFn: async () => (await apiClient.get("/users", { params: { role: "student" } })).data,
  });

  const linkedUser = student.user_id ? users.data?.find((u) => u.id === student.user_id) : null;

  const linkMutation = useMutation({
    mutationFn: async (user_id: string) =>
      (await apiClient.patch<StudentProfile>(`/students/${student.id}`, { user_id })).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["students"] });
      setLinkUserId("");
    },
  });

  // Alta directa: genera la contraseña aleatoria en el servidor (nunca la
  // elige quien administra) y la muestra una sola vez para copiarla.
  const createLoginMutation = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post<StudentLoginCreateResult>(`/students/${student.id}/create-login`, {
          username: createUsername.trim(),
          email: createEmail.trim() || null,
          display_name: createDisplayName.trim() || null,
        })
      ).data,
    onSuccess: (data) => {
      setCreatedResult(data.user);
      setCreateUsername("");
      setCreateEmail("");
      setCreateDisplayName("");
      queryClient.invalidateQueries({ queryKey: ["students"] });
      queryClient.invalidateQueries({ queryKey: ["users"] });
    },
  });

  const handleMutation = useMutation({
    mutationFn: async (handle: string) =>
      (
        await apiClient.patch(`/users/${student.user_id}`, { handle: handle.trim() || null })
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      queryClient.invalidateQueries({ queryKey: ["students"] });
    },
  });

  return (
    <Card title="Cuenta de acceso" description="Usuario con el que el alumno entra al aula virtual.">
      {createdResult && (
        <div role="status" className="mb-4 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-emerald-900">Cuenta creada</p>
              <p className="text-xs text-emerald-800">
                Copia la contraseña ahora: al cerrar este aviso no se puede volver a mostrar (tendrías que
                restablecerla desde Usuarios).
              </p>
            </div>
            <button type="button" onClick={() => setCreatedResult(null)}
              className="focus-ring shrink-0 rounded-full px-3 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100">
              Ya la copié
            </button>
          </div>
          <dl className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg bg-white p-2.5 ring-1 ring-emerald-200">
              <dt className="text-xs text-emerald-800">Usuario</dt>
              <dd className="mt-1 flex items-center justify-between gap-2">
                <code className="truncate text-sm font-semibold text-brand-900">{createdResult.username}</code>
                {createdResult.username && <CopyButton value={createdResult.username} label="Copiar" />}
              </dd>
            </div>
            <div className="rounded-lg bg-white p-2.5 ring-1 ring-emerald-200">
              <dt className="text-xs text-emerald-800">Contraseña temporal</dt>
              <dd className="mt-1 flex items-center justify-between gap-2">
                {createdResult.temporary_password ? (
                  <>
                    <code className="truncate text-sm font-semibold text-brand-900">{createdResult.temporary_password}</code>
                    <CopyButton value={createdResult.temporary_password} label="Copiar" />
                  </>
                ) : (
                  <span className="text-xs text-emerald-800">Se envió por correo; no se muestra aquí.</span>
                )}
              </dd>
            </div>
          </dl>
        </div>
      )}

      {student.user_id && !linkedUser && users.isLoading && <LoadingState label="Cargando cuenta…" />}
      {student.user_id && users.error && <ErrorState error={users.error} />}
      {student.user_id && users.data && !linkedUser && (
        <p className="text-sm text-brand-700">El alumno tiene una cuenta vinculada, pero no se encontró en la lista de usuarios.</p>
      )}

      {linkedUser ? (
        <div className="space-y-4">
          <dl className="grid gap-3 rounded-xl bg-brand-50/60 p-3 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-brand-700">Nombre visible</dt>
              <dd className="text-sm font-medium text-brand-900">{linkedUser.display_name}</dd>
            </div>
            <div>
              <dt className="text-xs text-brand-700">Usuario</dt>
              <dd className="text-sm font-medium text-brand-900">{linkedUser.username ?? "—"}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-brand-700">Correo</dt>
              <dd className="truncate text-sm font-medium text-brand-900" title={linkedUser.email ?? undefined}>{linkedUser.email ?? "—"}</dd>
            </div>
          </dl>
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              handleMutation.mutate(handleInput);
            }}
          >
            <div className="flex-1">
              <Field label="Nombre para menciones" htmlFor={ids.handle}
                hint={linkedUser.handle ? `Actual: @${linkedUser.handle}. Déjalo vacío y guarda para quitarlo.` : "Permite que lo mencionen con @ en el aula."}>
                <div className="relative">
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-brand-600">@</span>
                  <input
                    id={ids.handle}
                    className={`${inputClass} pl-7`}
                    placeholder={linkedUser.handle ?? "nombre.apellido"}
                    value={handleInput}
                    onChange={(e) => setHandleInput(e.target.value)}
                  />
                </div>
              </Field>
            </div>
            <button type="submit" disabled={handleMutation.isPending} className={`${secondaryBtn} sm:mb-5`}>
              {handleMutation.isPending ? "Guardando…" : "Guardar"}
            </button>
          </form>
          {handleMutation.isSuccess && <p role="status" className="text-sm font-medium text-emerald-700">Nombre para menciones actualizado.</p>}
          {handleMutation.isError && <ErrorState error={handleMutation.error} />}
        </div>
      ) : !student.user_id && (
        <div className="space-y-4">
          <div role="tablist" aria-label="Cómo dar acceso" className="inline-flex gap-1 rounded-full border border-brand-100 bg-brand-50/60 p-1">
            {([["create", "Crear cuenta nueva"], ["link", "Vincular cuenta existente"]] as const).map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={mode === key} onClick={() => setMode(key)}
                className={`focus-ring min-h-9 rounded-full px-3 text-sm font-medium ${
                  mode === key ? "bg-brand-800 text-white shadow-sm" : "text-brand-700 hover:bg-white"
                }`}>
                {label}
              </button>
            ))}
          </div>

          {mode === "create" ? (
            <form
              role="tabpanel"
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (createUsername.trim()) createLoginMutation.mutate();
              }}
            >
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Usuario *" htmlFor={ids.username}>
                  <input id={ids.username} className={inputClass} placeholder="nombre.apellido" autoComplete="off"
                    value={createUsername} onChange={(e) => setCreateUsername(e.target.value)} />
                </Field>
                <Field label="Nombre visible" htmlFor={ids.name} hint="Opcional si el alumno ya tiene nombre.">
                  <input id={ids.name} className={inputClass} placeholder={student.display_name ?? "Nombre completo"}
                    value={createDisplayName} onChange={(e) => setCreateDisplayName(e.target.value)} />
                </Field>
                <Field label="Correo" htmlFor={ids.email} hint="Opcional.">
                  <input id={ids.email} type="email" className={inputClass} autoComplete="off"
                    value={createEmail} onChange={(e) => setCreateEmail(e.target.value)} />
                </Field>
              </div>
              {createLoginMutation.isError && <ErrorState error={createLoginMutation.error} />}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-brand-700">La contraseña la genera el sistema y se muestra una sola vez.</p>
                <button type="submit" disabled={!createUsername.trim() || createLoginMutation.isPending} className={primaryBtn}>
                  {createLoginMutation.isPending ? "Creando…" : "Crear cuenta"}
                </button>
              </div>
            </form>
          ) : (
            <form
              role="tabpanel"
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (linkUserId) linkMutation.mutate(linkUserId);
              }}
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Field label="Cuenta de alumno sin expediente vinculado" htmlFor={ids.link}>
                    <select id={ids.link} className={inputClass} value={linkUserId} onChange={(e) => setLinkUserId(e.target.value)}>
                      <option value="">Selecciona una cuenta…</option>
                      {studentUsersWithoutProfile.data?.map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.display_name}
                          {user.username && ` (${user.username})`}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <button type="submit" disabled={!linkUserId || linkMutation.isPending} className={primaryBtn}>
                  {linkMutation.isPending ? "Vinculando…" : "Vincular"}
                </button>
              </div>
              {studentUsersWithoutProfile.data && studentUsersWithoutProfile.data.length === 0 && (
                <p className="text-xs text-brand-700">No hay cuentas de alumno disponibles para vincular.</p>
              )}
              {linkMutation.isError && <ErrorState error={linkMutation.error} />}
            </form>
          )}
        </div>
      )}
    </Card>
  );
}

const guardianLinkSchema = z.object({
  guardian_id: z.string().min(1, "Requerido."),
  relationship_label: z.string().min(1, "Requerido."),
  valid_from: z.string().min(1, "Requerido."),
});
type GuardianLinkForm = z.infer<typeof guardianLinkSchema>;

// El teléfono/email/etc. de cada tutor ya no se edita aquí: vive en su propia
// ficha (Administración > Tutores, GuardiansAdminPage.tsx) porque son datos
// del tutor, no del vínculo — aplican a todos los alumnos que tenga
// asignados, no solo a este. Este widget pasa a ser solo para elegir/quitar
// cuáles tutores están vinculados a este alumno puntual.
function StudentGuardiansCard({ student }: { student: StudentProfile }) {
  const queryClient = useQueryClient();
  const [confirmingRevokeId, setConfirmingRevokeId] = useState<string | null>(null);
  const ids = { guardian: useId(), relationship: useId(), from: useId() };
  const guardians = useQuery<GuardianLink[]>({
    queryKey: ["students", student.id, "guardians"],
    queryFn: async () => (await apiClient.get(`/students/${student.id}/guardians`)).data,
  });
  const guardianProfiles = useQuery<GuardianProfile[]>({
    queryKey: ["guardians"],
    queryFn: async () => (await apiClient.get("/guardians")).data,
  });

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isSubmitting },
  } = useForm<GuardianLinkForm>({
    resolver: zodResolver(guardianLinkSchema),
    defaultValues: { relationship_label: "madre/padre" },
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["students", student.id, "guardians"] });

  const createMutation = useMutation({
    mutationFn: async (values: GuardianLinkForm) =>
      (await apiClient.post(`/students/${student.id}/guardians`, values)).data,
    onSuccess: () => {
      invalidate();
      reset({ relationship_label: "madre/padre" });
    },
  });
  const revokeMutation = useMutation({
    mutationFn: async (linkId: string) =>
      (await apiClient.delete(`/students/${student.id}/guardians/${linkId}`)).data,
    onSuccess: () => {
      setConfirmingRevokeId(null);
      invalidate();
    },
  });

  const active = guardians.data?.filter((g) => g.status === "active") ?? [];

  return (
    <Card title="Tutores asignados" description="Los datos de contacto se editan en la ficha de cada tutor.">
      {guardians.isLoading && <LoadingState label="Cargando tutores…" />}
      {guardians.error && <ErrorState error={guardians.error} />}
      {guardians.data && active.length === 0 && (
        <p className="mb-4 rounded-lg border border-dashed border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Sin tutores asignados todavía.
        </p>
      )}
      {active.length > 0 && (
        <ul className="mb-4 grid gap-2 sm:grid-cols-2">
          {active.map((link) => (
            <li key={link.id} className="rounded-xl border border-brand-100 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 text-sm">
                  <Link
                    to={`/admin/guardians?selected=${link.guardian_id}`}
                    className="focus-ring rounded font-semibold text-brand-800 underline-offset-2 hover:text-brand-900 hover:underline"
                  >
                    {link.guardian_display_name ?? "Tutor eliminado"}
                  </Link>
                  <p className="text-xs capitalize text-brand-700">{link.relationship_label}</p>
                  <p className="mt-1 text-xs text-brand-800 tabular-nums">
                    {link.guardian_phone ?? <span className="text-brand-600">Sin teléfono registrado</span>}
                  </p>
                </div>
                {confirmingRevokeId !== link.id && (
                  <button
                    type="button"
                    onClick={() => setConfirmingRevokeId(link.id)}
                    className="focus-ring shrink-0 rounded-full px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                    aria-label={`Quitar a ${link.guardian_display_name ?? "este tutor"}`}
                  >
                    Quitar
                  </button>
                )}
              </div>
              {confirmingRevokeId === link.id && (
                <div role="alertdialog" aria-label="Confirmar" className="mt-2 flex flex-wrap items-center justify-end gap-2 rounded-lg bg-red-50 px-2.5 py-2">
                  <span className="mr-auto text-xs text-red-800">¿Quitar este tutor del alumno?</span>
                  <button type="button" onClick={() => setConfirmingRevokeId(null)}
                    className="focus-ring rounded-full px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-white">
                    Cancelar
                  </button>
                  <button type="button" className={dangerBtn} disabled={revokeMutation.isPending}
                    onClick={() => revokeMutation.mutate(link.id)}>
                    {revokeMutation.isPending ? "Quitando…" : "Sí, quitar"}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {revokeMutation.isError && <div className="mb-3"><ErrorState error={revokeMutation.error} /></div>}

      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="rounded-xl bg-brand-50/60 p-3 sm:p-4"
        noValidate
        aria-label="Agregar tutor"
      >
        <p className="mb-3 text-sm font-semibold text-brand-900">Agregar tutor</p>
        <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr_1fr_auto] sm:items-start">
          <Field label="Tutor" htmlFor={ids.guardian} error={errors.guardian_id?.message}>
            <select id={ids.guardian} className={inputClass} aria-invalid={errors.guardian_id ? true : undefined}
              {...register("guardian_id")}>
              <option value="">Selecciona…</option>
              {guardianProfiles.data?.map((guardian) => (
                <option key={guardian.id} value={guardian.id}>
                  {guardian.full_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Relación" htmlFor={ids.relationship} error={errors.relationship_label?.message}>
            <input id={ids.relationship} className={inputClass} list={`${ids.relationship}-options`}
              aria-invalid={errors.relationship_label ? true : undefined} {...register("relationship_label")} />
            <datalist id={`${ids.relationship}-options`}>
              {["madre/padre", "madre", "padre", "abuelo/a", "tío/a", "encargado/a"].map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
          </Field>
          <Field label="Desde" htmlFor={ids.from} error={errors.valid_from?.message}>
            <Controller
              control={control}
              name="valid_from"
              render={({ field }) => (
                <DatePicker
                  id={ids.from}
                  value={field.value ?? ""}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  className={inputClass}
                  aria-invalid={errors.valid_from ? true : undefined}
                />
              )}
            />
          </Field>
          <div className="sm:pt-[1.875rem]">
            <button type="submit" disabled={isSubmitting || createMutation.isPending} className={`${primaryBtn} w-full`}>
              <PlusIcon className="size-4" />
              {createMutation.isPending ? "Agregando…" : "Agregar"}
            </button>
          </div>
        </div>
        {createMutation.isError && <div className="mt-3"><ErrorState error={createMutation.error} /></div>}
        {guardianProfiles.data && guardianProfiles.data.length === 0 && (
          <p className="mt-3 text-xs text-brand-700">
            Todavía no hay tutores registrados.{" "}
            <Link to="/admin/guardians" className="focus-ring rounded font-medium underline">
              Crear uno en Administración &gt; Tutores
            </Link>
            .
          </p>
        )}
      </form>
    </Card>
  );
}

function StudentHistoryCard({ student }: { student: StudentProfile }) {
  const enrollments = useQuery<EnrollmentRecord[]>({
    queryKey: ["students", student.id, "enrollments"],
    queryFn: async () => (await apiClient.get(`/students/${student.id}/enrollments`)).data,
  });
  const years = useQuery<AcademicYear[]>({
    queryKey: ["academic-years"],
    queryFn: async () => (await apiClient.get("/academic-years")).data,
  });
  const sections = useQuery<Section[]>({
    queryKey: ["sections"],
    queryFn: async () => (await apiClient.get("/sections")).data,
  });

  const yearLabel = (id: string) => years.data?.find((y) => y.id === id)?.label ?? id.slice(0, 8);
  const sectionLabel = (id: string) => sections.data?.find((s) => s.id === id)?.name ?? id.slice(0, 8);

  return (
    <Card title="Historial académico" description="Matrículas del alumno por año y sección.">
      {enrollments.isLoading && <LoadingState label="Cargando matrículas…" />}
      {enrollments.error && <ErrorState error={enrollments.error} />}
      {enrollments.data && enrollments.data.length === 0 && (
        <p className="text-sm text-brand-700">
          Sin matrículas todavía. Se matricula desde Administración &gt; Academia &gt; Inscripciones.
        </p>
      )}
      {enrollments.data && enrollments.data.length > 0 && (
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="w-full border-collapse">
            <caption className="sr-only">Historial de matrículas</caption>
            <thead className="bg-brand-50">
              <tr>
                <th scope="col" className={th}>Año</th>
                <th scope="col" className={th}>Sección</th>
                <th scope="col" className={th}>Inicio</th>
                <th scope="col" className={th}>Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-100">
              {enrollments.data.map((enrollment) => (
                <tr key={enrollment.id}>
                  <td className={`${td} font-medium text-brand-900`}>{yearLabel(enrollment.academic_year_id)}</td>
                  <td className={td}>{sectionLabel(enrollment.section_id)}</td>
                  <td className={`${td} tabular-nums`}>{formatDateOnly(enrollment.starts_on)}</td>
                  <td className={td}>
                    <StatusBadge status={enrollment.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
