import { useEffect, useId, useRef } from "react";
import { Controller, useForm } from "react-hook-form";
import { useMutation } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { apiClient, ApiError } from "../lib/apiClient";
import { formatDateOnly } from "../lib/dates";
import type { AcademicYear, GradingPeriod } from "../lib/types";
import { DatePicker } from "./DatePicker";
import { CloseIcon } from "./icons";
import { ErrorState } from "./States";

const inputClass = "focus-ring w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm aria-invalid:border-red-500";
const labelClass = "mb-1 block text-sm font-medium text-slate-700";

function normalizeName(name: string) {
  return name.trim().replace(/\s+/g, " ").toLocaleLowerCase("es");
}

const fields = z.object({
  academic_year_id: z.string().min(1, "Selecciona el año académico."),
  name: z.string().trim().min(1, "Escribe el nombre del período.").transform((name) => name.replace(/\s+/g, " ")),
  starts_on: z.iso.date({ error: "Indica una fecha de inicio válida." }),
  ends_on: z.iso.date({ error: "Indica una fecha de fin válida." }),
});

export function GradingPeriodCreateDialog({ years, periods, initialYearId, onClose, onSaved }: {
  years: AcademicYear[];
  periods: GradingPeriod[];
  initialYearId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const id = useId();
  const selectedYearId = initialYearId || (years.length === 1 ? years[0].id : "");
  const schema = fields.superRefine((values, ctx) => {
    const year = years.find((item) => item.id === values.academic_year_id);
    if (!year) {
      ctx.addIssue({ code: "custom", path: ["academic_year_id"], message: "Selecciona un año académico disponible." });
      return;
    }
    const name = normalizeName(values.name);
    if (name && periods.some((period) =>
      period.academic_year_id === year.id && normalizeName(period.name) === name,
    )) {
      ctx.addIssue({ code: "custom", path: ["name"], message: "Ya existe un período con ese nombre en este año." });
    }
    if (values.starts_on < year.starts_on || values.starts_on > year.ends_on) {
      ctx.addIssue({ code: "custom", path: ["starts_on"], message: "El inicio debe estar dentro del año académico." });
    }
    if (values.ends_on < year.starts_on || values.ends_on > year.ends_on) {
      ctx.addIssue({ code: "custom", path: ["ends_on"], message: "El fin debe estar dentro del año académico." });
    } else if (values.ends_on <= values.starts_on) {
      ctx.addIssue({ code: "custom", path: ["ends_on"], message: "La fecha de fin debe ser posterior a la de inicio." });
    }
  });
  const { register, control, handleSubmit, setError, watch, formState: { errors } } = useForm<z.infer<typeof fields>>({
    resolver: zodResolver(schema),
    defaultValues: { academic_year_id: selectedYearId, name: "", starts_on: "", ends_on: "" },
  });
  const year = years.find((item) => item.id === watch("academic_year_id"));

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);

  function dismiss() {
    dialogRef.current?.close();
    onClose();
  }

  const create = useMutation({
    mutationFn: async (values: z.infer<typeof fields>) => apiClient.post("/grading-periods", values),
    onSuccess: () => {
      onSaved();
      dismiss();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        setError("name", { type: "server", message: error.message }, { shouldFocus: true });
      }
    },
  });

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-title`}
      className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-lg overflow-visible rounded-xl bg-white text-brand-900 shadow-xl backdrop:bg-slate-900/40"
      onCancel={(event) => {
        event.preventDefault();
        if (!create.isPending) dismiss();
      }}
    >
      <div className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl">
        <div className="flex items-center justify-between gap-3 border-b border-brand-100 px-5 py-4">
          <h2 id={`${id}-title`} className="font-display text-lg font-semibold">Agregar período</h2>
          <button type="button" aria-label="Cerrar" disabled={create.isPending} onClick={dismiss}
            className="focus-ring rounded-md p-1.5 text-slate-600 hover:bg-brand-50 disabled:opacity-50">
            <CloseIcon />
          </button>
        </div>
        <form className="space-y-4 p-5" noValidate onSubmit={handleSubmit((values) => {
          if (!create.isPending) create.mutate(values);
        })}>
          <fieldset disabled={create.isPending} className="space-y-4">
            <div>
              <label className={labelClass} htmlFor={`${id}-year`}>Año académico</label>
              <select id={`${id}-year`} className={inputClass} autoFocus={!selectedYearId}
                aria-required="true" aria-invalid={Boolean(errors.academic_year_id)}
                aria-describedby={errors.academic_year_id ? `${id}-year-error` : undefined}
                {...register("academic_year_id")}>
                {!initialYearId && <option value="">Selecciona un año…</option>}
                {years.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
              <FieldError id={`${id}-year-error`} message={errors.academic_year_id?.message} />
              {year && <p className="mt-1 text-xs text-slate-600">
                Del {formatDateOnly(year.starts_on)} al {formatDateOnly(year.ends_on)}.
              </p>}
            </div>
            <div>
              <label className={labelClass} htmlFor={`${id}-name`}>Nombre del período</label>
              <input id={`${id}-name`} className={inputClass} autoFocus={Boolean(selectedYearId)}
                placeholder="Ej. Primer bimestre" aria-required="true" aria-invalid={Boolean(errors.name)}
                aria-describedby={errors.name ? `${id}-name-error` : undefined} {...register("name")} />
              <FieldError id={`${id}-name-error`} message={errors.name?.message} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {([["starts_on", "Inicio"], ["ends_on", "Fin"]] as const).map(([name, label]) => (
                <div key={name}>
                  <label className={labelClass} htmlFor={`${id}-${name}`}>{label}</label>
                  <Controller control={control} name={name} render={({ field }) => (
                    <DatePicker id={`${id}-${name}`} value={field.value} onChange={field.onChange}
                      onBlur={field.onBlur} className={inputClass} disabled={create.isPending}
                      aria-required aria-invalid={Boolean(errors[name])}
                      aria-describedby={errors[name] ? `${id}-${name}-error` : undefined} />
                  )} />
                  <FieldError id={`${id}-${name}-error`} message={errors[name]?.message} />
                </div>
              ))}
            </div>
          </fieldset>
          {create.isError && !(create.error instanceof ApiError && create.error.status === 409) && (
            <ErrorState error={create.error} />
          )}
          <div className="flex flex-wrap justify-end gap-2 border-t border-brand-100 pt-3">
            <button type="button" onClick={dismiss} disabled={create.isPending}
              className="focus-ring rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              Cancelar
            </button>
            <button type="submit" disabled={create.isPending}
              className="focus-ring rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">
              {create.isPending ? "Guardando…" : "Guardar período"}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  return message ? <p id={id} role="alert" className="mt-1 text-xs text-red-700">{message}</p> : null;
}
