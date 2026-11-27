import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiClient } from "../lib/apiClient";
import type { CourseBatchEnrollResult, CourseEnrollableStudent } from "../lib/types";
import { CloseIcon } from "./icons";
import { ErrorState, LoadingState } from "./States";

const NO_SECTION = "__none__";

function normalize(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es");
}

// Inscribir varios alumnos a la vez desde la ficha del curso. Los candidatos son
// el alumnado del colegio que todavía no está en el curso (GET
// /courses/{id}/enrollable-students), con su sección en el año del curso para
// filtrar y seleccionar de un clic a "los de esta sección", que es el caso más
// común. La inscripción es todo o nada (POST /courses/{id}/students/batch).
export function CourseEnrollDialog({
  courseId,
  courseSectionId,
  onClose,
  onEnrolled,
}: {
  courseId: string;
  courseSectionId: string | null;
  onClose: () => void;
  onEnrolled: (result: CourseBatchEnrollResult) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const [search, setSearch] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  const candidates = useQuery<CourseEnrollableStudent[]>({
    queryKey: ["courses", courseId, "enrollable-students"],
    queryFn: async () => (await apiClient.get(`/courses/${courseId}/enrollable-students`)).data,
  });

  const enroll = useMutation({
    mutationFn: async (studentIds: string[]) =>
      (
        await apiClient.post<CourseBatchEnrollResult>(`/courses/${courseId}/students/batch`, {
          student_ids: studentIds,
        })
      ).data,
    onSuccess: (result) => {
      onEnrolled(result);
      dismiss();
    },
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    // showModal() enfoca el primer control (la X de cerrar); el foco útil es el buscador.
    searchRef.current?.focus();
    return () => {
      dialog?.close();
    };
  }, []);

  function dismiss() {
    dialogRef.current?.close();
    onClose();
  }

  const all = candidates.data ?? [];
  const sections = [...new Map(
    all.filter((s) => s.section_id).map((s) => [s.section_id as string, s.section_label ?? ""]),
  )].sort((a, b) => a[1].localeCompare(b[1], "es"));
  const hasUnsectioned = all.some((s) => !s.section_id);
  const courseSection = sections.find(([sectionId]) => sectionId === courseSectionId);
  const courseSectionStudents = all.filter((s) => s.section_id === courseSectionId);

  const terms = normalize(search).trim().split(/\s+/).filter(Boolean);
  const visible = all.filter((student) => {
    if (sectionFilter === NO_SECTION ? student.section_id : sectionFilter && student.section_id !== sectionFilter) {
      return false;
    }
    const label = normalize(`${student.display_name ?? ""} ${student.student_number}`);
    return terms.every((term) => label.includes(term));
  });
  const visibleSelected = visible.filter((s) => selected.has(s.id)).length;
  const allVisibleSelected = visible.length > 0 && visibleSelected === visible.length;

  function toggle(studentId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  }

  function toggleVisible() {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const student of visible) {
        if (allVisibleSelected) next.delete(student.id);
        else next.add(student.id);
      }
      return next;
    });
  }

  function selectCourseSection() {
    setSelected((prev) => new Set([...prev, ...courseSectionStudents.map((s) => s.id)]));
  }

  const count = selected.size;
  const busy = enroll.isPending;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-desc`}
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-2xl overflow-visible rounded-2xl bg-white text-brand-900 shadow-2xl backdrop:bg-brand-900/50"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) dismiss();
      }}
    >
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <header className="flex items-start justify-between gap-3 border-b border-brand-100 px-5 py-4 sm:px-6">
          <div>
            <h2 id={`${id}-title`} className="font-display text-xl font-semibold">
              Inscribir alumnos
            </h2>
            <p id={`${id}-desc`} className="text-sm text-brand-700">
              Elige uno o varios alumnos del colegio para agregarlos a este curso.
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar"
            disabled={busy}
            onClick={dismiss}
            className="focus-ring rounded-full p-2 text-brand-700 hover:bg-brand-50 disabled:opacity-50"
          >
            <CloseIcon className="size-5" />
          </button>
        </header>

        <div className="space-y-3 border-b border-brand-100 px-5 py-4 sm:px-6">
          <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
            <div>
              <label htmlFor={`${id}-search`} className="mb-1 block text-xs font-medium text-brand-700">
                Buscar
              </label>
              <input
                id={`${id}-search`}
                ref={searchRef}
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Nombre o matrícula"
                className="focus-ring min-h-11 w-full rounded-xl border border-brand-100 bg-brand-50/50 px-3 text-sm placeholder:text-brand-400 focus:bg-white"
              />
            </div>
            {(sections.length > 0 || hasUnsectioned) && (
              <div>
                <label htmlFor={`${id}-section`} className="mb-1 block text-xs font-medium text-brand-700">
                  Sección este año
                </label>
                <select
                  id={`${id}-section`}
                  value={sectionFilter}
                  onChange={(event) => setSectionFilter(event.target.value)}
                  className="focus-ring min-h-11 w-full rounded-xl border border-brand-100 bg-white px-3 text-sm"
                >
                  <option value="">Todas</option>
                  {sections.map(([sectionId, label]) => (
                    <option key={sectionId} value={sectionId}>
                      {label}
                    </option>
                  ))}
                  {hasUnsectioned && <option value={NO_SECTION}>Sin matrícula este año</option>}
                </select>
              </div>
            )}
          </div>
          {courseSection && courseSectionStudents.length > 0 && (
            <button
              type="button"
              onClick={selectCourseSection}
              disabled={courseSectionStudents.every((s) => selected.has(s.id))}
              className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-full bg-accent-300 px-3 text-sm font-semibold text-brand-900 hover:bg-accent-400 disabled:cursor-default disabled:opacity-60"
            >
              Seleccionar los {courseSectionStudents.length} de {courseSection[1]}
            </button>
          )}
        </div>

        <div className="min-h-48 flex-1 overflow-y-auto px-2 py-2 sm:px-3">
          {candidates.isLoading && <LoadingState label="Cargando alumnos…" />}
          {candidates.isError && <ErrorState error={candidates.error} />}
          {candidates.data && all.length === 0 && (
            <p className="px-3 py-8 text-center text-sm text-brand-700">
              Todos los alumnos del colegio ya están inscritos en este curso.
            </p>
          )}
          {candidates.data && all.length > 0 && (
            <>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm font-semibold text-brand-800 hover:bg-brand-50">
                <input
                  type="checkbox"
                  className="focus-ring size-4 accent-brand-700"
                  checked={allVisibleSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = visibleSelected > 0 && !allVisibleSelected;
                  }}
                  disabled={visible.length === 0}
                  onChange={toggleVisible}
                />
                {terms.length || sectionFilter
                  ? `Seleccionar los ${visible.length} resultados`
                  : `Seleccionar todos (${visible.length})`}
              </label>
              {visible.length === 0 ? (
                <p role="status" className="px-3 py-6 text-center text-sm text-brand-700">
                  Ningún alumno coincide con la búsqueda.
                </p>
              ) : (
                <ul aria-label="Alumnos disponibles" className="divide-y divide-brand-50">
                  {visible.map((student) => {
                    const name = student.display_name ?? "Sin nombre registrado";
                    const checked = selected.has(student.id);
                    return (
                      <li key={student.id}>
                        <label
                          className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 ${
                            checked ? "bg-brand-50" : "hover:bg-brand-50/60"
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="focus-ring size-4 shrink-0 accent-brand-700"
                            checked={checked}
                            onChange={() => toggle(student.id)}
                          />
                          <span
                            aria-hidden="true"
                            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-100 font-display text-sm font-bold text-brand-800"
                          >
                            {name.charAt(0).toUpperCase()}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-brand-900">{name}</span>
                            <span className="block truncate text-xs text-brand-600">
                              Matrícula {student.student_number}
                            </span>
                            <span className="block truncate text-xs text-slate-600 sm:hidden">
                              {student.section_label ?? "Sin matrícula este año"}
                            </span>
                          </span>
                          <span
                            className={`hidden shrink-0 rounded-full px-2 py-0.5 text-xs font-medium sm:inline ${
                              student.section_id === courseSectionId && courseSectionId
                                ? "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {student.section_label ?? "Sin matrícula este año"}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>

        <footer className="space-y-3 border-t border-brand-100 px-5 py-4 sm:px-6">
          {enroll.isError && <ErrorState error={enroll.error} />}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-brand-800" aria-live="polite">
              {count === 0
                ? "Ningún alumno seleccionado"
                : count === 1
                  ? "1 alumno seleccionado"
                  : `${count} alumnos seleccionados`}
              {count > 0 && (
                <button
                  type="button"
                  onClick={() => setSelected(new Set())}
                  disabled={busy}
                  className="focus-ring ml-2 rounded text-sm font-medium text-brand-700 underline-offset-2 hover:underline"
                >
                  Quitar selección
                </button>
              )}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={dismiss}
                disabled={busy}
                className="focus-ring inline-flex min-h-11 items-center rounded-full border border-brand-200 bg-white px-5 text-sm font-medium text-brand-800 hover:bg-brand-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={count === 0 || busy}
                onClick={() => enroll.mutate([...selected])}
                className="focus-ring inline-flex min-h-11 items-center rounded-full bg-brand-800 px-5 text-sm font-semibold text-white hover:bg-brand-900 disabled:opacity-50"
              >
                {busy
                  ? "Inscribiendo…"
                  : count > 1
                    ? `Inscribir ${count} alumnos`
                    : "Inscribir alumno"}
              </button>
            </div>
          </div>
        </footer>
      </div>
    </dialog>
  );
}
