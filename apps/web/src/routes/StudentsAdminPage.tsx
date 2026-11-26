import { useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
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
import { CloseIcon, UploadIcon } from "../components/icons";
import { StudentAvatar } from "../components/StudentAvatar";
import { DatePicker } from "../components/DatePicker";
import { CopyButton } from "../components/CopyButton";

const inputClass = "focus-ring w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm";
const th = "px-2 py-1.5 text-left text-xs font-medium text-brand-700";
const td = "px-2 py-1.5 text-sm text-slate-700";
const actionBtn = "admin-row-action focus-ring";

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-brand-100 bg-white p-4">
      <h2 className="mb-3 text-sm font-semibold text-brand-900">{title}</h2>
      {children}
    </section>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-slate-600">{label}</label>
      {children}
      {error && <p className="mt-0.5 text-xs text-red-600">{error}</p>}
    </div>
  );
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

function StudentsAdminContent({ canManageUsers }: { canManageUsers: boolean }) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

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
      setSelectedId(profile.id);
    },
  });

  const selected = students.data?.find((s) => s.id === selectedId) ?? null;

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: "Administración", to: "/admin" }, { label: "Alumnos" }]} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-brand-900">Alumnos</h1>
          <p className="text-sm text-brand-700">
            Datos personales, fotografía, tutores asignados, cuenta de acceso y matrículas, todo en
            un solo lugar.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
        >
          {showCreate ? "Cancelar" : "Nuevo alumno"}
        </button>
      </div>

      {showCreate && (
        <section className="rounded-xl border border-brand-100 bg-white p-4">
          <form
            onSubmit={handleSubmit((values) => createMutation.mutate(values))}
            className="grid gap-3 sm:grid-cols-4"
            noValidate
          >
            <Field label="Número de alumno" error={errors.student_number?.message}>
              <input className={inputClass} {...register("student_number")} />
            </Field>
            <Field label="Nombres">
              <input className={inputClass} {...register("first_name")} />
            </Field>
            <Field label="Apellidos">
              <input className={inputClass} {...register("last_name")} />
            </Field>
            <Field label="Fecha de nacimiento">
              <Controller
                control={control}
                name="birth_date"
                render={({ field }) => (
                  <DatePicker
                    value={field.value ?? ""}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    className={inputClass}
                  />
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
        </section>
      )}

      {students.isLoading && <LoadingState label="Cargando alumnos…" />}
      {students.error && <ErrorState error={students.error} />}
      {students.data && students.data.length === 0 && (
        <EmptyState title="Todavía no hay alumnos" description="Crea el primero con «Nuevo alumno»." />
      )}

      {students.data && students.data.length > 0 && (
        <div className="space-y-6">
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {students.data.map((student) => {
              const name = student.display_name ?? "Sin nombre registrado";
              const isSelected = student.id === selectedId;
              return (
                <li key={student.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(student.id)}
                    className={`focus-ring flex w-full flex-col items-center gap-2 rounded-xl border bg-white p-3 text-center shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
                      isSelected
                        ? "border-brand-400 ring-2 ring-brand-200"
                        : "border-brand-100 hover:border-brand-300"
                    }`}
                  >
                    <StudentAvatar photoFileId={student.photo_file_id} name={name} size="h-16 w-16" />
                    <div className="min-w-0 w-full">
                      <p
                        className="truncate font-display text-sm font-medium text-brand-900"
                        title={name}
                      >
                        {name}
                      </p>
                      <p
                        className="truncate text-xs text-slate-500"
                        title={`Matrícula ${student.student_number}`}
                      >
                        Matrícula {student.student_number}
                      </p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          {selected ? (
            <StudentDetailPanel key={selected.id} student={selected} canManageUsers={canManageUsers} />
          ) : (
            <EmptyState
              title="Selecciona un alumno"
              description="Haz clic en una tarjeta para ver y editar su expediente."
            />
          )}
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

  return (
    <div className="space-y-4">
      <Card title="Datos personales">
        <form
          onSubmit={handleSubmit((values) => updateMutation.mutate(values))}
          aria-busy={updateMutation.isPending}
          noValidate
        >
          <fieldset disabled={updateMutation.isPending} className="grid min-w-0 gap-3 sm:grid-cols-3">
            <Field label="Nombres">
              <input className={inputClass} {...register("first_name")} />
            </Field>
            <Field label="Apellidos">
              <input className={inputClass} {...register("last_name")} />
            </Field>
            <Field label="Fecha de nacimiento">
              <Controller
                control={control}
                name="birth_date"
                render={({ field }) => (
                  <DatePicker
                    value={field.value ?? ""}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    className={inputClass}
                  />
                )}
              />
            </Field>
            <div className="col-span-full flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={!isDirty || updateMutation.isPending}
                className="focus-ring min-h-11 rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
              >
                {updateMutation.isPending ? "Guardando…" : "Guardar cambios"}
              </button>
              {isDirty && <button type="button" className={actionBtn} onClick={() => reset()}>Descartar cambios</button>}
              {updateMutation.isSuccess && !isDirty && <span role="status" className="text-sm text-emerald-700">Cambios guardados.</span>}
            </div>
          </fieldset>
        </form>
        {updateMutation.isError && <ErrorState error={updateMutation.error} />}
      </Card>

      <StudentPhotoCard student={student} />
      {canManageUsers && <StudentAccountCard student={student} />}
      <StudentGuardiansCard student={student} />
      <StudentHistoryCard student={student} />
    </div>
  );
}

function StudentPhotoCard({ student }: { student: StudentProfile }) {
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

  return (
    <Card title="Fotografía">
      <div className="flex items-center gap-4">
        <StudentAvatar
          photoFileId={student.photo_file_id}
          name={student.display_name ?? student.student_number}
          size="h-20 w-20"
        />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={uploadMutation.isPending}
            className="focus-ring inline-flex items-center gap-1.5 rounded-md border border-slate-300 px-2.5 py-1 text-xs hover:bg-slate-100 disabled:opacity-60"
          >
            <UploadIcon className="h-4 w-4" />
            {student.photo_file_id ? "Cambiar foto" : "Subir foto"}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={onFileSelected}
            disabled={uploadMutation.isPending}
            className="hidden"
          />
          {uploadMutation.isPending && selectedName && (
            <p className="max-w-[12rem] truncate text-xs text-slate-500" title={selectedName}>
              Subiendo {selectedName}…
            </p>
          )}
          {uploadMutation.isError && <ErrorState error={uploadMutation.error} />}
        </div>
      </div>
    </Card>
  );
}

function StudentAccountCard({ student }: { student: StudentProfile }) {
  const queryClient = useQueryClient();
  const [linkUserId, setLinkUserId] = useState("");
  const [handleInput, setHandleInput] = useState("");
  const [createUsername, setCreateUsername] = useState("");
  const [createEmail, setCreateEmail] = useState("");
  const [createDisplayName, setCreateDisplayName] = useState("");
  const [createdResult, setCreatedResult] = useState<UserCreateResult | null>(null);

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
    <Card title="Cuenta de acceso">
      {createdResult && (
        <div className="mb-3 space-y-2 rounded-md border border-emerald-200 bg-emerald-50 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-emerald-900">Cuenta creada</p>
            <button
              type="button"
              onClick={() => setCreatedResult(null)}
              className="text-xs text-emerald-700 hover:underline"
            >
              Cerrar
            </button>
          </div>
          <p className="text-xs text-emerald-800">
            Copia la contraseña ahora: una vez que cierres este aviso no se puede volver a
            mostrar (tendrías que restablecerla desde Usuarios).
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-emerald-900">Usuario:</span>
            <code className="rounded bg-white px-2 py-0.5 text-sm">{createdResult.username}</code>
            {createdResult.username && (
              <CopyButton value={createdResult.username} label="Copiar usuario" />
            )}
          </div>
          {createdResult.temporary_password ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-emerald-900">Contraseña:</span>
              <code className="rounded bg-white px-2 py-0.5 text-sm">
                {createdResult.temporary_password}
              </code>
              <CopyButton value={createdResult.temporary_password} label="Copiar contraseña" />
            </div>
          ) : (
            <p className="text-xs text-emerald-800">
              La contraseña se envió por correo a la cuenta; no se muestra aquí.
            </p>
          )}
        </div>
      )}

      {linkedUser ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">
            {linkedUser.display_name}
            {linkedUser.username && ` · usuario: ${linkedUser.username}`}
            {linkedUser.email && ` · ${linkedUser.email}`}
          </p>
          <div className="flex items-end gap-2">
            <Field label="@username (para que lo puedan mencionar)">
              <div className="flex items-center gap-1">
                <span className="text-slate-400">@</span>
                <input
                  className={inputClass}
                  placeholder={linkedUser.handle ?? "nombre.apellido"}
                  value={handleInput}
                  onChange={(e) => setHandleInput(e.target.value)}
                />
              </div>
            </Field>
            <button
              type="button"
              disabled={handleMutation.isPending}
              onClick={() => handleMutation.mutate(handleInput)}
              className={actionBtn + " disabled:opacity-60"}
            >
              Guardar
            </button>
          </div>
          {linkedUser.handle && !handleInput && (
            <p className="text-xs text-slate-500">Usuario actual: @{linkedUser.handle}</p>
          )}
          {handleMutation.isError && <ErrorState error={handleMutation.error} />}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-500">Este alumno todavía no tiene cuenta de acceso.</p>

          <div className="space-y-2 rounded-md bg-slate-50 p-3">
            <p className="text-sm font-medium text-slate-700">Crear cuenta nueva</p>
            <div className="grid gap-2 sm:grid-cols-3">
              <Field label="Usuario">
                <input
                  className={inputClass}
                  placeholder="nombre.apellido"
                  value={createUsername}
                  onChange={(e) => setCreateUsername(e.target.value)}
                />
              </Field>
              <Field label="Nombre (opcional si ya tiene nombre propio)">
                <input
                  className={inputClass}
                  placeholder={student.display_name ?? "Nombre completo"}
                  value={createDisplayName}
                  onChange={(e) => setCreateDisplayName(e.target.value)}
                />
              </Field>
              <Field label="Correo (opcional)">
                <input
                  type="email"
                  className={inputClass}
                  value={createEmail}
                  onChange={(e) => setCreateEmail(e.target.value)}
                />
              </Field>
            </div>
            <button
              type="button"
              disabled={!createUsername.trim() || createLoginMutation.isPending}
              onClick={() => createLoginMutation.mutate()}
              className={actionBtn + " disabled:opacity-60"}
            >
              Crear cuenta y generar contraseña
            </button>
            {createLoginMutation.isError && <ErrorState error={createLoginMutation.error} />}
          </div>

          <p className="text-sm font-medium text-slate-700">O vincular cuenta existente</p>
          <div className="flex items-end gap-2">
            <Field label="Cuenta de alumno sin perfil vinculado">
              <select
                className={inputClass}
                value={linkUserId}
                onChange={(e) => setLinkUserId(e.target.value)}
              >
                <option value="">Selecciona…</option>
                {studentUsersWithoutProfile.data?.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.display_name}
                    {user.username && ` (${user.username})`}
                  </option>
                ))}
              </select>
            </Field>
            <button
              type="button"
              disabled={!linkUserId || linkMutation.isPending}
              onClick={() => linkMutation.mutate(linkUserId)}
              className={actionBtn + " disabled:opacity-60"}
            >
              Vincular
            </button>
          </div>
          {linkMutation.isError && <ErrorState error={linkMutation.error} />}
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
    onSuccess: invalidate,
  });

  const active = guardians.data?.filter((g) => g.status === "active") ?? [];

  return (
    <Card title="Tutores asignados">
      {guardians.isLoading && <LoadingState label="Cargando tutores…" />}
      {guardians.error && <ErrorState error={guardians.error} />}
      {guardians.data && active.length === 0 && (
        <p className="mb-3 text-sm text-slate-500">Sin tutores asignados todavía.</p>
      )}
      {active.length > 0 && (
        <ul className="mb-3 space-y-2">
          {active.map((link) => (
            <li key={link.id} className="flex items-start justify-between gap-2 text-sm">
              <div className="min-w-0">
                <Link
                  to={`/admin/guardians?selected=${link.guardian_id}`}
                  className="focus-ring hover:underline"
                >
                  {link.guardian_display_name ?? "Tutor eliminado"}
                </Link>
                <span className="ml-1 text-xs text-slate-500">({link.relationship_label})</span>
                <p className="text-xs text-slate-500">
                  <span className="text-slate-500">Tel.: </span>
                  {link.guardian_phone ?? "Sin teléfono registrado"}
                </p>
              </div>
              <button
                type="button"
                disabled={revokeMutation.isPending}
                onClick={() => revokeMutation.mutate(link.id)}
                title="Quitar tutor"
                aria-label={`Quitar a ${link.guardian_display_name ?? "este tutor"}`}
                className="focus-ring shrink-0 rounded-md border border-slate-300 p-1 hover:bg-slate-100 disabled:opacity-60"
              >
                <CloseIcon className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {revokeMutation.isError && <ErrorState error={revokeMutation.error} />}

      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-3 sm:grid-cols-4"
        noValidate
      >
        <Field label="Tutor" error={errors.guardian_id?.message}>
          <select className={inputClass} {...register("guardian_id")}>
            <option value="">Selecciona…</option>
            {guardianProfiles.data?.map((guardian) => (
              <option key={guardian.id} value={guardian.id}>
                {guardian.full_name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Relación" error={errors.relationship_label?.message}>
          <input className={inputClass} {...register("relationship_label")} />
        </Field>
        <Field label="Desde" error={errors.valid_from?.message}>
          <Controller
            control={control}
            name="valid_from"
            render={({ field }) => (
              <DatePicker
                value={field.value ?? ""}
                onChange={field.onChange}
                onBlur={field.onBlur}
                className={inputClass}
              />
            )}
          />
        </Field>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={isSubmitting}
            className="focus-ring w-full rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Agregar
          </button>
        </div>
      </form>
      {createMutation.isError && <ErrorState error={createMutation.error} />}
      {guardianProfiles.data && guardianProfiles.data.length === 0 && (
        <p className="mt-2 text-xs text-slate-500">
          Todavía no hay tutores registrados.{" "}
          <Link to="/admin/guardians" className="underline">
            Crear uno en Administración &gt; Tutores
          </Link>
          .
        </p>
      )}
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
    <Card title="Historial académico">
      {enrollments.isLoading && <LoadingState label="Cargando matrículas…" />}
      {enrollments.error && <ErrorState error={enrollments.error} />}
      {enrollments.data && enrollments.data.length === 0 && (
        <p className="text-sm text-slate-500">Sin matrículas todavía.</p>
      )}
      {enrollments.data && enrollments.data.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-brand-100">
                <th scope="col" className={th}>Año</th>
                <th scope="col" className={th}>Sección</th>
                <th scope="col" className={th}>Inicio</th>
                <th scope="col" className={th}>Estado</th>
              </tr>
            </thead>
            <tbody>
              {enrollments.data.map((enrollment) => (
                <tr key={enrollment.id} className="border-b border-slate-100">
                  <td className={td}>{yearLabel(enrollment.academic_year_id)}</td>
                  <td className={td}>{sectionLabel(enrollment.section_id)}</td>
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
    </Card>
  );
}
