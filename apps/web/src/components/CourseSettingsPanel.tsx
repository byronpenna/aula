import { useState, type ReactNode } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../lib/apiClient";
import { formatTimeOnly } from "../lib/dates";
import type { Course, CourseModality, CourseScheduleSlot, Teacher } from "../lib/types";
import { ErrorState, LoadingState } from "./States";
import { DatePicker } from "./DatePicker";

// Opciones de un curso editables desde su propia ficha (CourseDetailPage), no
// solo desde Administración > Academia > Cursos (AcademicsAdminPage.tsx):
// mismo subconjunto de campos que esa pantalla ya expone ahí (fechas,
// modalidad, horario, docente), a propósito sin sección/materia-grado/año —
// cambiarlos después de creado el curso puede desalinear matrículas, rúbricas
// y notas ya existentes, así que ese cambio sigue reservado a recrear el curso.
// Solo visible para quien tiene `academics:manage` (ver uso en
// CourseDetailPage.tsx), igual permiso que ya protege estos endpoints en el
// backend.

const inputClass = "focus-ring min-h-11 w-full rounded-xl border border-brand-100 bg-white px-3 text-sm text-brand-900";
const actionBtn =
  "focus-ring inline-flex min-h-9 items-center rounded-full border border-brand-200 bg-white px-3 text-xs font-medium text-brand-800 hover:bg-brand-50 disabled:opacity-60";

const COURSE_MODALITY_LABELS: Record<CourseModality, string> = {
  virtual: "Virtual",
  presencial: "Presencial",
  mixto: "Mixto",
};
const COURSE_MODALITY_OPTIONS = Object.keys(COURSE_MODALITY_LABELS) as CourseModality[];
const WEEKDAY_LABELS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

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
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-brand-700">{label}</span>
      {children}
      {error && <span className="mt-0.5 block text-xs text-red-600">{error}</span>}
    </label>
  );
}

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

// Lo abre el botón "Opciones del curso" del encabezado (CourseDetailPage.tsx):
// el panel no tiene su propio botón de abrir para que haya un solo lugar donde
// editar el curso.
export function CourseSettingsPanel({ courseId, onClose }: { courseId: string; onClose: () => void }) {
  const { data: course, isLoading, error } = useQuery<Course>({
    queryKey: ["courses", courseId],
    queryFn: async () => (await apiClient.get(`/courses/${courseId}`)).data,
  });

  return (
    <section
      aria-labelledby="course-settings-title"
      className="rounded-2xl border border-brand-200 bg-white p-4 shadow-sm sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 id="course-settings-title" className="font-display text-base font-semibold text-brand-900">
            Opciones del curso
          </h2>
          <p className="text-sm text-brand-700">Fechas, modalidad, horario y docentes asignados.</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="focus-ring inline-flex min-h-11 items-center rounded-full border border-brand-200 bg-white px-4 text-sm font-medium text-brand-800 hover:bg-brand-50"
        >
          Cerrar
        </button>
      </div>
      <div className="mt-4 border-t border-brand-50 pt-4">
        {isLoading && <LoadingState label="Cargando curso…" />}
        {error && <ErrorState error={error} />}
        {course && <CourseSettingsForm course={course} />}
      </div>
    </section>
  );
}

function CourseSettingsForm({ course }: { course: Course }) {
  const queryClient = useQueryClient();
  const [teacherToAssign, setTeacherToAssign] = useState("");

  const teachers = useQuery<Teacher[]>({
    queryKey: ["teachers"],
    queryFn: async () => (await apiClient.get("/teachers")).data,
  });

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
      (await apiClient.post(`/courses/${course.id}/teachers`, { teacher_user_id: teacherId }))
        .data,
    onSuccess: () => {
      invalidate();
      setTeacherToAssign("");
    },
  });

  const availableTeachers = (teachers.data ?? []).filter(
    (t) => !course.teacher_user_ids.includes(t.id),
  );
  const assignedTeachers = (teachers.data ?? []).filter((t) =>
    course.teacher_user_ids.includes(t.id),
  );

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleSubmit((values) => updateMutation.mutate(values))}
        className="grid gap-3 sm:grid-cols-3"
        noValidate
      >
        <Field label="Fecha de inicio" error={errors.starts_on?.message}>
          <Controller
            control={control}
            name="starts_on"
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
        <Field label="Fecha de fin" error={errors.ends_on?.message}>
          <Controller
            control={control}
            name="ends_on"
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
        <Field label="Modalidad" error={errors.modality?.message}>
          <select className={inputClass} {...register("modality")}>
            {COURSE_MODALITY_OPTIONS.map((modality) => (
              <option key={modality} value={modality}>
                {COURSE_MODALITY_LABELS[modality]}
              </option>
            ))}
          </select>
        </Field>
        <div className="sm:col-span-3 flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={isSubmitting}
            className="focus-ring inline-flex min-h-9 items-center rounded-full bg-brand-800 px-4 text-xs font-semibold text-white hover:bg-brand-900 disabled:opacity-60"
          >
            Guardar
          </button>
          <button
            type="button"
            disabled={statusMutation.isPending}
            onClick={() => statusMutation.mutate(course.status === "archived" ? "activate" : "archive")}
            className={`${actionBtn} disabled:opacity-60`}
          >
            {course.status === "archived" ? "Reactivar curso" : "Archivar curso"}
          </button>
        </div>
        {updateMutation.isError && (
          <div className="sm:col-span-3">
            <ErrorState error={updateMutation.error} />
          </div>
        )}
        {statusMutation.isError && (
          <div className="sm:col-span-3">
            <ErrorState error={statusMutation.error} />
          </div>
        )}
      </form>

      {course.modality !== "virtual" && (
        <CourseScheduleEditor courseId={course.id} modality={course.modality} />
      )}

      <div className="border-t border-brand-50 pt-3">
        <p className="mb-1 text-xs font-medium text-brand-700">Docente(s) encargado(s)</p>
        <p className="mb-2 text-sm text-brand-800">
          {assignedTeachers.length > 0 ? (
            assignedTeachers.map((t) => t.display_name).join(", ")
          ) : (
            <span className="text-amber-700">Sin asignar</span>
          )}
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
            className={`${actionBtn} disabled:opacity-60`}
          >
            Asignar
          </button>
        </div>
        {assignTeacherMutation.isError && <ErrorState error={assignTeacherMutation.error} />}
      </div>
    </div>
  );
}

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
    <div className="border-t border-brand-50 pt-3">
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
    setSlots((prev) => [
      ...prev,
      { weekday: 0, start_time: "07:00", end_time: "08:00", location: "" },
    ]);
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
            <button type="button" onClick={() => removeSlot(index)} className={actionBtn}>
              Quitar
            </button>
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button type="button" onClick={addSlot} className={actionBtn}>
          Agregar franja
        </button>
        <button
          type="button"
          disabled={saveMutation.isPending}
          onClick={() => saveMutation.mutate()}
          className="focus-ring inline-flex min-h-9 items-center rounded-full bg-brand-800 px-4 text-xs font-semibold text-white hover:bg-brand-900 disabled:opacity-60"
        >
          Guardar horario
        </button>
      </div>
      {saveMutation.isError && <ErrorState error={saveMutation.error} />}
    </div>
  );
}
