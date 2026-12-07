import { useEffect, useId, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { formatDateOnly } from "../lib/dates";
import {
  admissionsApi,
  money,
  type EnrollmentDraft,
  type EnrollmentOptions,
  type RecordEnrollment,
} from "../lib/admissions";

// Aprobar una matrícula (interna o de las familias) exige inscribir al alumno en
// una sección del año, asignarle el plan de pagos y cobrar la matrícula, que es
// la primera cuota del plan. El cobro queda registrado en Contabilidad como
// cualquier otro (efectivo con vuelto, o tarjeta con su autorización).

const inputClass =
  "focus-ring mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-700 aria-[invalid=true]:border-red-500";

export function useEnrollmentOptions(schoolYear: number) {
  const { activeSchoolId } = useAuth();
  return useQuery({
    queryKey: ["admission-enrollment-options", activeSchoolId, schoolYear],
    queryFn: () => admissionsApi.enrollmentOptions(schoolYear),
    enabled: Number.isInteger(schoolYear) && schoolYear >= 2000 && schoolYear <= 2100,
  });
}

function sectionName(section: { name: string; grade_level_name: string | null }) {
  return section.grade_level_name ? `${section.grade_level_name} · ${section.name}` : section.name;
}

function Field({ label, error, hint, children, id }: {
  label: string;
  error?: string;
  hint?: ReactNode;
  id: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-slate-800">
        {label}<span className="text-red-700" aria-hidden="true"> *</span>
      </label>
      {children}
      {hint && !error && <p id={`${id}-hint`} className="mt-1 text-xs text-slate-600">{hint}</p>}
      {error && <p id={`${id}-error`} className="mt-1 text-xs font-medium text-red-700">{error}</p>}
    </div>
  );
}

/** Qué falta configurar para poder aprobar matrículas de ese año, si algo. */
function missingSetup(options: EnrollmentOptions): string | null {
  if (!options.academic_year_id) {
    return `No existe el año académico ${options.school_year}. Créelo en Académico, con sus secciones, y su plan de pagos en Planes de pago.`;
  }
  if (!options.year_open) return `El año académico ${options.academic_year_label} está cerrado.`;
  if (options.sections.length === 0) {
    return `El año ${options.academic_year_label} todavía no tiene secciones. Créelas en Académico.`;
  }
  if (options.plans.length === 0) {
    return `El año ${options.academic_year_label} no tiene un plan de pagos activo con cuotas. Configúrelo en Planes de pago.`;
  }
  return null;
}

export function EnrollmentPaymentFields({
  value,
  onChange,
  options,
  errors,
  disabled,
  lockedSection,
}: {
  value: EnrollmentDraft;
  onChange: (next: EnrollmentDraft) => void;
  options: EnrollmentOptions;
  errors: Record<string, string>;
  disabled?: boolean;
  /** Alumno ya inscrito ese año: solo puede quedar en esa sección. */
  lockedSection?: { id: string; name: string } | null;
}) {
  const ids = {
    section: useId(),
    plan: useId(),
    tendered: useId(),
    authorization: useId(),
    paidAt: useId(),
  };
  const set = (changes: Partial<EnrollmentDraft>) => onChange({ ...value, ...changes });

  // Valores por omisión: el plan que trae la matrícula y la sección ya asignada.
  useEffect(() => {
    const changes: Partial<EnrollmentDraft> = {};
    if (!value.payment_plan_id && options.default_plan_id) changes.payment_plan_id = options.default_plan_id;
    if (lockedSection && value.section_id !== lockedSection.id) changes.section_id = lockedSection.id;
    if (Object.keys(changes).length > 0) onChange({ ...value, ...changes });
  }, [options.default_plan_id, lockedSection?.id]);

  const missing = missingSetup(options);
  if (missing) {
    return (
      <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        {missing} Sin eso no se puede aprobar la matrícula.
      </p>
    );
  }

  const plan = options.plans.find((p) => p.id === value.payment_plan_id);
  const tendered = Number(value.amount_tendered);
  const change =
    plan && value.method === "cash" && value.amount_tendered.trim() && !Number.isNaN(tendered)
      ? tendered - Number(plan.enrollment_fee)
      : null;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={ids.section} label="Sección" error={errors.section_id}
          hint={lockedSection ? "Ya está inscrito en esta sección este año." : undefined}>
          <select id={ids.section} className={inputClass} value={value.section_id}
            disabled={disabled || Boolean(lockedSection)} aria-invalid={Boolean(errors.section_id)}
            onChange={(event) => set({ section_id: event.target.value })}>
            <option value="">Seleccione…</option>
            {options.sections.map((section) => (
              <option key={section.id} value={section.id}>{sectionName(section)}</option>
            ))}
          </select>
        </Field>
        <Field id={ids.plan} label="Plan de pagos" error={errors.payment_plan_id}
          hint={plan ? `${plan.installments} cuotas, ${money(plan.total_amount)} en total.` : undefined}>
          <select id={ids.plan} className={inputClass} value={value.payment_plan_id}
            disabled={disabled} aria-invalid={Boolean(errors.payment_plan_id)}
            onChange={(event) => set({ payment_plan_id: event.target.value })}>
            <option value="">Seleccione…</option>
            {options.plans.map((option) => (
              <option key={option.id} value={option.id}>
                {option.name} (matrícula {money(option.enrollment_fee)})
              </option>
            ))}
          </select>
        </Field>
      </div>

      {plan && (
        <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-brand-50 px-4 py-3">
          <p className="text-sm text-slate-700">
            Matrícula: primera cuota del plan, vence el {formatDateOnly(plan.enrollment_due_date)}.
            Las otras {plan.installments - 1} quedan pendientes en Contabilidad.
          </p>
          <p className="font-display text-2xl font-bold tabular-nums text-brand-900">{money(plan.enrollment_fee)}</p>
        </div>
      )}

      <fieldset>
        <legend className="text-sm font-medium text-slate-800">
          Forma de pago<span className="text-red-700" aria-hidden="true"> *</span>
        </legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {([["cash", "Efectivo"], ["card", "Tarjeta"]] as const).map(([method, label]) => (
            <label key={method}
              className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                value.method === method
                  ? "border-brand-600 bg-brand-50 font-medium text-brand-900"
                  : "border-slate-300 bg-white text-slate-800 hover:border-brand-300"}`}>
              <input type="radio" className="size-4 accent-brand-600" checked={value.method === method}
                disabled={disabled} onChange={() => set({ method })} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        {value.method === "cash" ? (
          <Field id={ids.tendered} label="Recibido" error={errors.amount_tendered}
            hint={change !== null && change >= 0 ? <>Vuelto: <strong className="tabular-nums">{money(change)}</strong></> : undefined}>
            <input id={ids.tendered} type="number" min={0} step="0.01" inputMode="decimal" className={inputClass}
              value={value.amount_tendered} disabled={disabled} aria-invalid={Boolean(errors.amount_tendered)}
              placeholder={plan ? Number(plan.enrollment_fee).toFixed(2) : ""}
              onChange={(event) => set({ amount_tendered: event.target.value })} />
          </Field>
        ) : (
          <Field id={ids.authorization} label="N.º de autorización" error={errors.authorization_number}>
            <input id={ids.authorization} className={inputClass} maxLength={60} autoComplete="off"
              value={value.authorization_number} disabled={disabled}
              aria-invalid={Boolean(errors.authorization_number)}
              onChange={(event) => set({ authorization_number: event.target.value })} />
          </Field>
        )}
        <Field id={ids.paidAt} label="Fecha de pago">
          <input id={ids.paidAt} type="date" className={inputClass} value={value.paid_at} disabled={disabled}
            onChange={(event) => set({ paid_at: event.target.value })} />
        </Field>
      </div>
    </div>
  );
}

/** Matrícula aprobada: dónde quedó inscrito, su plan y el cobro de la matrícula. */
export function EnrollmentRecordCard({ record }: { record: RecordEnrollment }) {
  const payment = record.payment;
  const section = [record.grade_level_name, record.section_name].filter(Boolean).join(" · ");
  return (
    <article className="flex flex-col gap-3 rounded-xl border border-brand-100 bg-white p-4 md:col-span-2">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-brand-700">Inscripción y pago de matrícula</h3>
        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${
          payment ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-amber-50 text-amber-900 ring-amber-300"}`}>
          {payment ? "Matrícula pagada" : "Matrícula sin pagar"}
        </span>
      </header>
      <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        <Row label="Año / sección" value={[record.academic_year_label, section].filter(Boolean).join(" — ")} />
        <Row label="Plan de pagos" value={record.plan_name} />
        <Row label="Matrícula" value={record.enrollment_fee ? money(record.enrollment_fee) : null} />
        {payment && (
          <>
            <Row label="Pagada el" value={formatDateOnly(payment.paid_at)} />
            <Row label="Forma de pago" value={payment.method === "cash" ? "Efectivo" : "Tarjeta"} />
            {payment.method === "cash" ? (
              <Row label="Recibido / vuelto"
                value={`${money(payment.amount_tendered)} / ${money(payment.change_given)}`} />
            ) : (
              <Row label="Autorización" value={payment.authorization_number} />
            )}
          </>
        )}
      </dl>
      {!payment && (
        <p className="text-sm text-amber-900">
          El pago de la matrícula se anuló en Contabilidad. Regístrelo de nuevo allí.
        </p>
      )}
      <div className="pt-1">
        <Link to="/admin/accounting" className="admin-row-action">Ver en Contabilidad</Link>
      </div>
    </article>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="flex gap-2">
      <dt className="w-32 shrink-0 text-slate-600">{label}</dt>
      <dd className="min-w-0 break-words font-medium tabular-nums text-slate-900">{value}</dd>
    </div>
  );
}
