import { DatePicker } from "../components/DatePicker";
import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { apiClient } from "../lib/apiClient";
import type {
  AcademicYear,
  EnrolledStudent,
  PaymentPlan,
  PaymentPlanInstallment,
  PaymentPlanWithInstallments,
  Permissions,
} from "../lib/types";
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from "../components/States";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { StatusBadge } from "../components/StatusBadge";
import { CalendarIcon, CloseIcon, PlusIcon } from "../components/icons";
import { formatMoney as money, formatMonth } from "../lib/money";

const inputClass =
  "focus-ring block min-h-10 w-full rounded-lg border border-brand-200 bg-white px-3 py-2 text-sm text-brand-900 shadow-xs hover:border-brand-300 aria-invalid:border-red-400";
const labelClass = "mb-1.5 block text-sm font-medium text-brand-900";
const primaryBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-brand-800 px-4 text-sm font-semibold text-white shadow-sm hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-60";
const secondaryBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-brand-200 bg-white px-4 text-sm font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-60";
const dangerGhostBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center rounded-full px-3 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60";
const dangerBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center rounded-full bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60";
const sectionClass = "rounded-2xl border border-brand-100 bg-white shadow-sm";

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

// El día de la primera cuota se conserva mes a mes, salvo que el mes destino
// tenga menos días (ej. 31 de enero -> 28/29 de febrero) — evita que se
// desborde al mes siguiente.
function addMonths(startDate: string, offset: number): string {
  const [year, month, day] = startDate.split("-").map(Number);
  const totalMonths = (month - 1) + offset;
  const resultYear = year + Math.floor(totalMonths / 12);
  const resultMonth = (totalMonths % 12) + 1;
  const clampedDay = Math.min(day, daysInMonth(resultYear, resultMonth));
  return `${resultYear}-${String(resultMonth).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}`;
}

// Mismo cálculo que billing/service.py::_split_amount, solo para previsualizar
// antes de guardar — el backend es la fuente de verdad una vez se envía.
function previewSplit(total: number, count: number): number[] {
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / count);
  const remainder = cents % count;
  return Array.from({ length: count }, (_, i) => (base + (i < remainder ? 1 : 0)) / 100);
}

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const paymentPlansKey = (yearId: string) => ["academic-years", yearId, "payment-plans"];
const enrolledKey = (yearId: string) => ["academic-years", yearId, "enrolled-students"];

function usePaymentPlans(yearId: string) {
  return useQuery<PaymentPlanWithInstallments[]>({
    queryKey: paymentPlansKey(yearId),
    queryFn: async () => (await apiClient.get(`/academic-years/${yearId}/payment-plans`)).data,
  });
}

function useEnrolledStudents(yearId: string) {
  return useQuery<EnrolledStudent[]>({
    queryKey: enrolledKey(yearId),
    queryFn: async () => (await apiClient.get(`/academic-years/${yearId}/enrolled-students`)).data,
  });
}

// Planes de pago por año académico (sección nueva, permiso billing:manage): el
// monto anual se divide en mensualidades (PaymentPlanInstallment); "quiénes se
// inscriben al año escolar" reutiliza la matrícula ya existente (Enrollment), no
// es un mecanismo de inscripción aparte — ver billing/service.py::list_enrolled_students.
export function BillingAdminPage() {
  const {
    data: permissions,
    isLoading,
    error,
  } = useQuery<Permissions>({
    queryKey: ["me", "permissions"],
    queryFn: async () => (await apiClient.get("/me/permissions")).data,
  });

  const years = useQuery<AcademicYear[]>({
    queryKey: ["academic-years"],
    queryFn: async () => (await apiClient.get("/academic-years")).data,
  });
  const [selectedYearId, setSelectedYearId] = useState("");
  const yearId =
    selectedYearId ||
    years.data?.find((y) => y.status === "active")?.id ||
    years.data?.[0]?.id ||
    "";
  const yearSelectId = useId();

  if (isLoading) return <LoadingState label="Cargando…" />;
  if (error) return <ErrorState error={error} />;
  if (!permissions?.permissions.includes("billing:manage")) {
    return (
      <ForbiddenState message="Solo administración escolar o finanzas pueden gestionar planes de pago." />
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs items={[{ label: "Administración", to: "/admin" }, { label: "Planes de pago" }]} />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <h1 className="font-display text-2xl font-bold text-brand-900">Planes de pago</h1>
            <p className="mt-1 text-sm text-brand-700">
              Define el monto anual, divídelo en mensualidades y asígnalo a los alumnos matriculados
              en el año. Los cobros se registran en{" "}
              <Link to="/admin/accounting" className="focus-ring rounded font-medium text-brand-800 underline underline-offset-2 hover:text-brand-900">
                Contabilidad
              </Link>
              .
            </p>
          </div>
          {years.data && years.data.length > 0 && (
            <div className="sm:w-64 sm:shrink-0">
              <label htmlFor={yearSelectId} className={labelClass}>Año académico</label>
              <select
                id={yearSelectId}
                value={yearId}
                onChange={(e) => setSelectedYearId(e.target.value)}
                className={inputClass}
              >
                {years.data.map((year) => (
                  <option key={year.id} value={year.id}>
                    {year.label}{year.status === "active" ? " (activo)" : ""}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {years.isLoading && <LoadingState label="Cargando años…" />}
      {years.error && <ErrorState error={years.error} />}
      {years.data && years.data.length === 0 && (
        <EmptyState
          title="Sin años académicos todavía"
          description="Crea un año académico desde Administración > Academia antes de definir planes de pago."
        />
      )}

      {yearId && (
        <div key={yearId} className="space-y-6">
          <BillingSummary yearId={yearId} />
          <PaymentPlansSection yearId={yearId} />
          <EnrolledStudentsSection yearId={yearId} />
        </div>
      )}
    </div>
  );
}

function BillingSummary({ yearId }: { yearId: string }) {
  const plans = usePaymentPlans(yearId);
  const students = useEnrolledStudents(yearId);
  const activePlans = plans.data?.filter(({ plan }) => plan.status === "active").length;
  const withoutMonths = plans.data?.filter(
    ({ plan, installments }) => plan.status === "active" && installments.length === 0,
  ).length;
  const enrolled = students.data?.length;
  const withoutPlan = students.data?.filter((s) => !s.has_payment_plan).length;
  const coverage = enrolled ? Math.round((100 * (enrolled - (withoutPlan ?? 0))) / enrolled) : null;

  const tile = (label: string, value: ReactNode, detail?: ReactNode, tone?: "warn") => (
    <div className="rounded-xl border border-brand-100 bg-white p-4 shadow-sm">
      <dt className="text-xs font-medium uppercase tracking-wide text-brand-700">{label}</dt>
      <dd className={`mt-1 font-display text-2xl font-semibold tabular-nums ${tone === "warn" ? "text-amber-800" : "text-brand-900"}`}>
        {value ?? <span aria-label="Cargando" className="inline-block h-7 w-10 rounded bg-brand-100 motion-safe:animate-pulse" />}
      </dd>
      {detail && <dd className="mt-0.5 text-xs text-brand-700">{detail}</dd>}
    </div>
  );

  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tile("Planes activos", activePlans,
        withoutMonths ? `${withoutMonths} sin mensualidades` : plans.data ? "Todos con mensualidades" : null)}
      {tile("Matriculados", enrolled)}
      {tile("Sin plan asignado", withoutPlan, withoutPlan ? "Requieren asignación" : students.data ? "Todos asignados" : null,
        withoutPlan ? "warn" : undefined)}
      {tile("Cobertura", coverage === null ? (students.data ? "—" : undefined) : `${coverage} %`,
        coverage !== null && (
          <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-brand-50" aria-hidden="true">
            <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${coverage}%` }} />
          </span>
        ))}
    </dl>
  );
}

const planSchema = z.object({
  name: z.string().min(1, "Requerido."),
  total_amount: z
    .string()
    .min(1, "Requerido.")
    .refine((v) => Number(v) > 0, "Debe ser mayor que cero."),
});
type PlanForm = z.infer<typeof planSchema>;

function PaymentPlansSection({ yearId }: { yearId: string }) {
  const queryClient = useQueryClient();
  const queryKey = paymentPlansKey(yearId);
  const { data, isLoading, error } = usePaymentPlans(yearId);
  const [showArchived, setShowArchived] = useState(false);
  const nameId = useId();
  const amountId = useId();

  const invalidate = () => queryClient.invalidateQueries({ queryKey });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PlanForm>({ resolver: zodResolver(planSchema) });

  const createMutation = useMutation({
    mutationFn: async (values: PlanForm) =>
      (await apiClient.post(`/academic-years/${yearId}/payment-plans`, values)).data,
    onSuccess: () => {
      invalidate();
      reset();
    },
  });

  const statusMutation = useMutation({
    mutationFn: async ({ planId, action }: { planId: string; action: "archive" | "activate" }) =>
      (await apiClient.post(`/payment-plans/${planId}/${action}`)).data,
    onSuccess: invalidate,
  });

  const archivedCount = data?.filter(({ plan }) => plan.status === "archived").length ?? 0;
  const visible = data?.filter(({ plan }) => showArchived || plan.status !== "archived") ?? [];

  return (
    <section aria-labelledby="plans-heading" className={sectionClass}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-brand-100 px-4 py-4 sm:px-5">
        <div>
          <h2 id="plans-heading" className="font-display text-lg font-semibold text-brand-900">Planes de este año</h2>
          <p className="text-sm text-brand-700">Cada plan define un monto anual y su calendario de cuotas.</p>
        </div>
        {archivedCount > 0 && (
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-brand-800">
            <input type="checkbox" className="focus-ring size-4 rounded accent-brand-700"
              checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            Mostrar archivados ({archivedCount})
          </label>
        )}
      </div>

      <form
        onSubmit={handleSubmit((values) => createMutation.mutate(values))}
        className="grid gap-3 border-b border-brand-100 bg-brand-50/50 px-4 py-4 sm:grid-cols-[2fr_1fr_auto] sm:items-start sm:px-5"
        noValidate
        aria-label="Nuevo plan de pago"
      >
        <div>
          <label htmlFor={nameId} className={labelClass}>Nombre del plan</label>
          <input id={nameId} className={inputClass} placeholder="Ej. 10 cuotas"
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? `${nameId}-error` : undefined}
            {...register("name")} />
          {errors.name && <p id={`${nameId}-error`} className="mt-1 text-xs text-red-700">{errors.name.message}</p>}
        </div>
        <div>
          <label htmlFor={amountId} className={labelClass}>Monto total anual (USD)</label>
          <div className="relative">
            <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-brand-600">$</span>
            <input id={amountId} type="number" step="0.01" min="0" inputMode="decimal" placeholder="0.00"
              className={`${inputClass} pl-7 tabular-nums`}
              aria-invalid={errors.total_amount ? true : undefined}
              aria-describedby={errors.total_amount ? `${amountId}-error` : undefined}
              {...register("total_amount")} />
          </div>
          {errors.total_amount && (
            <p id={`${amountId}-error`} className="mt-1 text-xs text-red-700">{errors.total_amount.message}</p>
          )}
        </div>
        <div className="sm:pt-[1.875rem]">
          <button type="submit" disabled={isSubmitting || createMutation.isPending} className={`${primaryBtn} w-full`}>
            <PlusIcon className="size-4" />
            {createMutation.isPending ? "Creando…" : "Crear plan"}
          </button>
        </div>
        {createMutation.isError && (
          <div className="sm:col-span-3"><ErrorState error={createMutation.error} /></div>
        )}
      </form>

      <div className="p-4 sm:p-5">
        {isLoading && <LoadingState label="Cargando planes…" />}
        {error && <ErrorState error={error} />}
        {data && data.length === 0 && (
          <EmptyState
            title="Sin planes todavía"
            description="Crea el primero con el formulario de arriba: nombre y monto total anual."
          />
        )}
        {data && data.length > 0 && visible.length === 0 && (
          <EmptyState title="Todos los planes están archivados" description="Activa «Mostrar archivados» para verlos." />
        )}
        {visible.length > 0 && (
          <div className="grid gap-4 xl:grid-cols-2">
            {visible.map(({ plan, installments }) => (
              <PlanCard
                key={plan.id}
                plan={plan}
                installments={installments}
                statusPending={statusMutation.isPending && statusMutation.variables?.planId === plan.id}
                onArchiveToggle={() =>
                  statusMutation.mutate({
                    planId: plan.id,
                    action: plan.status === "archived" ? "activate" : "archive",
                  })
                }
                onInstallmentsSaved={invalidate}
                onDeleted={invalidate}
              />
            ))}
          </div>
        )}
        {statusMutation.isError && <div className="mt-3"><ErrorState error={statusMutation.error} /></div>}
      </div>
    </section>
  );
}

function PlanCard({
  plan,
  installments,
  statusPending,
  onArchiveToggle,
  onInstallmentsSaved,
  onDeleted,
}: {
  plan: PaymentPlan;
  installments: PaymentPlanInstallment[];
  statusPending: boolean;
  onArchiveToggle: () => void;
  onInstallmentsSaved: () => void;
  onDeleted: () => void;
}) {
  const [isEditingMonths, setIsEditingMonths] = useState(false);
  const [firstDueDate, setFirstDueDate] = useState("");
  const [count, setCount] = useState(10);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const countId = useId();
  const archived = plan.status === "archived";

  const setInstallmentsMutation = useMutation({
    mutationFn: async (dueDates: string[]) =>
      (await apiClient.post(`/payment-plans/${plan.id}/installments`, { due_dates: dueDates }))
        .data,
    onSuccess: () => {
      onInstallmentsSaved();
      setIsEditingMonths(false);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => (await apiClient.delete(`/payment-plans/${plan.id}`)).data,
    onSuccess: () => {
      setConfirmingDelete(false);
      onDeleted();
    },
  });

  const validCount = count >= 1 && count <= 24;
  const preview = firstDueDate && validCount ? previewSplit(Number(plan.total_amount), count) : [];
  const monthly = installments.length > 0 ? Number(plan.total_amount) / installments.length : null;

  return (
    <article className={`flex flex-col rounded-xl border p-4 ${archived ? "border-slate-200 bg-slate-50" : "border-brand-100 bg-white"}`}>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate font-display text-base font-semibold text-brand-900">{plan.name}</h3>
          <p className="mt-0.5 text-sm text-brand-700">
            <span className="font-display text-xl font-semibold text-brand-900 tabular-nums">{money(plan.total_amount)}</span>
            <span className="ml-1">/ año</span>
          </p>
        </div>
        <StatusBadge status={plan.status} />
      </header>

      <div className="mt-3 flex-1">
        {installments.length === 0 ? (
          <p className="rounded-lg border border-dashed border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Sin mensualidades: define los meses para poder cobrar este plan.
          </p>
        ) : (
          <>
            <p className="text-sm text-brand-700">
              {installments.length} cuotas
              {monthly !== null && <> · aprox. <span className="tabular-nums">{money(monthly)}</span> al mes</>}
            </p>
            <ol className="mt-2 grid grid-cols-3 gap-1.5 sm:grid-cols-4">
              {installments.map((installment) => (
                <li key={installment.id} className="rounded-lg bg-brand-50 px-2 py-1.5 text-center">
                  <span className="block text-xs font-medium capitalize text-brand-700">{formatMonth(installment.due_date)}</span>
                  <span className="block text-sm font-semibold tabular-nums text-brand-900">{money(installment.amount)}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </div>

      {isEditingMonths && (
        <form
          aria-label={`Mensualidades de ${plan.name}`}
          className="mt-4 space-y-3 rounded-xl border border-brand-100 bg-brand-50/60 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!firstDueDate || count < 1) return;
            const dueDates = Array.from({ length: count }, (_, i) => addMonths(firstDueDate, i));
            setInstallmentsMutation.mutate(dueDates);
          }}
        >
          {installments.length > 0 && (
            <p className="text-xs text-brand-700">Al guardar se reemplaza el calendario actual de {installments.length} cuotas.</p>
          )}
          <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
            <div>
              <label htmlFor={`first-due-date-${plan.id}`} className={labelClass}>
                Fecha de la primera cuota
              </label>
              <DatePicker
                id={`first-due-date-${plan.id}`}
                value={firstDueDate}
                onChange={setFirstDueDate}
                className={inputClass}
                aria-required
              />
            </div>
            <div>
              <label htmlFor={countId} className={labelClass}>N.º de cuotas</label>
              <input
                id={countId}
                type="number"
                min={1}
                max={24}
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
                className={`${inputClass} tabular-nums`}
              />
            </div>
          </div>
          {preview.length > 0 ? (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Vista previa</p>
              <ol className="mt-1.5 grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                {preview.map((amount, i) => (
                  <li key={i} className="rounded-lg border border-brand-100 bg-white px-2 py-1.5 text-center">
                    <span className="block text-xs capitalize text-brand-700">{formatMonth(addMonths(firstDueDate, i))}</span>
                    <span className="block text-sm font-semibold tabular-nums text-brand-900">{money(amount)}</span>
                  </li>
                ))}
              </ol>
              <p className="mt-1.5 text-right text-xs text-brand-700">
                Total: <span className="font-semibold tabular-nums text-brand-900">{money(plan.total_amount)}</span>
              </p>
            </div>
          ) : (
            <p className="flex items-center gap-1.5 text-xs text-brand-700">
              <CalendarIcon className="size-4" />
              {validCount ? "Elige la fecha de la primera cuota para ver el calendario." : "El número de cuotas debe estar entre 1 y 24."}
            </p>
          )}
          {setInstallmentsMutation.isError && <ErrorState error={setInstallmentsMutation.error} />}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={secondaryBtn} onClick={() => setIsEditingMonths(false)}>
              Cancelar
            </button>
            <button type="submit" disabled={!firstDueDate || !validCount || setInstallmentsMutation.isPending} className={primaryBtn}>
              {setInstallmentsMutation.isPending ? "Guardando…" : "Guardar mensualidades"}
            </button>
          </div>
        </form>
      )}

      {deleteMutation.isError && <div className="mt-3"><ErrorState error={deleteMutation.error} /></div>}

      <footer className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-brand-100 pt-3">
        {confirmingDelete ? (
          <div role="alertdialog" aria-label="Confirmar eliminación"
            className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 px-3 py-2">
            <span className="text-sm text-red-800">¿Eliminar el plan «{plan.name}»? No se puede deshacer.</span>
            <div className="flex gap-2">
              <button type="button" className={secondaryBtn} onClick={() => setConfirmingDelete(false)}>
                Cancelar
              </button>
              <button type="button" onClick={() => deleteMutation.mutate()} disabled={deleteMutation.isPending} className={dangerBtn}>
                {deleteMutation.isPending ? "Eliminando…" : "Sí, eliminar"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {!isEditingMonths && (
                <button
                  type="button"
                  className={installments.length === 0 && !archived ? primaryBtn : secondaryBtn}
                  aria-expanded={isEditingMonths}
                  disabled={setInstallmentsMutation.isPending}
                  onClick={() => {
                    setFirstDueDate("");
                    setCount(10);
                    setInstallmentsMutation.reset();
                    setIsEditingMonths(true);
                  }}
                >
                  <CalendarIcon className="size-4" />
                  {installments.length === 0 ? "Definir meses" : "Redefinir meses"}
                </button>
              )}
              <button type="button" className={secondaryBtn} onClick={onArchiveToggle} disabled={statusPending}>
                {archived ? "Reactivar" : "Archivar"}
              </button>
            </div>
            <button type="button" onClick={() => setConfirmingDelete(true)} className={dangerGhostBtn}>
              Eliminar plan
            </button>
          </>
        )}
      </footer>
    </article>
  );
}

type PlanFilter = "all" | "without" | "with";

function EnrolledStudentsSection({ yearId }: { yearId: string }) {
  const queryClient = useQueryClient();
  const queryKey = enrolledKey(yearId);
  const { data, isLoading, error } = useEnrolledStudents(yearId);
  const plans = usePaymentPlans(yearId);
  const activePlans = plans.data?.filter(({ plan }) => plan.status === "active") ?? [];

  const [assigningStudentId, setAssigningStudentId] = useState<string | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [confirmingUnassignId, setConfirmingUnassignId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<PlanFilter>("all");
  const searchId = useId();

  const assignMutation = useMutation({
    mutationFn: async ({ studentId, planId }: { studentId: string; planId: string }) =>
      (
        await apiClient.post(`/academic-years/${yearId}/students/${studentId}/payment-plan`, {
          payment_plan_id: planId,
        })
      ).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      setAssigningStudentId(null);
      setSelectedPlanId("");
    },
  });

  const unassignMutation = useMutation({
    mutationFn: async (studentId: string) =>
      (await apiClient.delete(`/academic-years/${yearId}/students/${studentId}/payment-plan`))
        .data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      setConfirmingUnassignId(null);
    },
  });

  const counts = {
    all: data?.length ?? 0,
    without: data?.filter((s) => !s.has_payment_plan).length ?? 0,
    with: data?.filter((s) => s.has_payment_plan).length ?? 0,
  };
  const term = normalize(search.trim());
  const rows = (data ?? []).filter((student) => {
    if (filter === "without" && student.has_payment_plan) return false;
    if (filter === "with" && !student.has_payment_plan) return false;
    if (!term) return true;
    return normalize(`${student.display_name ?? ""} ${student.student_number}`).includes(term);
  });
  const filters: { key: PlanFilter; label: string }[] = [
    { key: "all", label: "Todos" },
    { key: "without", label: "Sin plan" },
    { key: "with", label: "Con plan" },
  ];

  return (
    <section aria-labelledby="students-heading" className={sectionClass}>
      <div className="space-y-3 border-b border-brand-100 px-4 py-4 sm:px-5">
        <div>
          <h2 id="students-heading" className="font-display text-lg font-semibold text-brand-900">
            Alumnos matriculados este año
          </h2>
          <p className="text-sm text-brand-700">Asigna a cada alumno el plan que pagará durante el año.</p>
        </div>
        {data && data.length > 0 && (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div role="group" aria-label="Filtrar por plan" className="inline-flex w-fit gap-1 rounded-full border border-brand-100 bg-brand-50/60 p-1">
              {filters.map(({ key, label }) => (
                <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
                  className={`focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium ${
                    filter === key ? "bg-brand-800 text-white shadow-sm" : "text-brand-700 hover:bg-white"
                  }`}>
                  {label}
                  <span className={`rounded-full px-1.5 text-xs tabular-nums ${filter === key ? "bg-white/20" : "bg-white text-brand-800"}`}>
                    {counts[key]}
                  </span>
                </button>
              ))}
            </div>
            <div className="relative sm:w-72">
              <label htmlFor={searchId} className="sr-only">Buscar alumno</label>
              <input id={searchId} type="search" value={search} onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nombre o número" className={`${inputClass} pr-9`} />
              {search && (
                <button type="button" aria-label="Limpiar búsqueda" onClick={() => setSearch("")}
                  className="focus-ring absolute inset-y-0 right-1 my-auto grid size-8 place-items-center rounded-full text-brand-600 hover:bg-brand-50">
                  <CloseIcon className="size-4" />
                </button>
              )}
            </div>
          </div>
        )}
        {data && data.length > 0 && plans.data && activePlans.length === 0 && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            No hay planes activos en este año. Crea o reactiva un plan para poder asignarlo.
          </p>
        )}
      </div>

      <div className={data && data.length > 0 ? "" : "p-4 sm:p-5"}>
        {isLoading && <LoadingState label="Cargando alumnos…" />}
        {error && <ErrorState error={error} />}
        {data && data.length === 0 && (
          <EmptyState
            title="Sin alumnos matriculados"
            description="Matricula alumnos en este año desde Administración > Academia > Inscripciones."
          />
        )}
        {data && data.length > 0 && rows.length === 0 && (
          <div className="p-4 sm:p-5">
            <EmptyState title="Ningún alumno coincide" description="Prueba con otro nombre o cambia el filtro." />
          </div>
        )}
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Alumnos matriculados y su plan de pago</caption>
              <thead className="bg-brand-50 text-xs font-semibold text-brand-900">
                <tr>
                  <th scope="col" className="px-4 py-3 sm:px-5">Alumno</th>
                  <th scope="col" className="px-4 py-3">Plan de pago</th>
                  <th scope="col" className="px-4 py-3 text-right sm:px-5">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {rows.map((student) => (
                  <tr key={student.id} className="align-middle hover:bg-brand-50/40">
                    <th scope="row" className="px-4 py-3 font-normal sm:px-5">
                      <span className="block font-medium text-brand-900">{student.display_name ?? "Sin nombre"}</span>
                      <span className="block text-xs text-brand-600 tabular-nums">N.º {student.student_number}</span>
                    </th>
                    <td className="px-4 py-3">
                      {student.has_payment_plan ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">
                          <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />Asignado
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
                          <span aria-hidden="true" className="size-1.5 rounded-full bg-amber-500" />Sin plan
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 sm:px-5">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {assigningStudentId === student.id ? (
                          <form
                            aria-label={`Asignar plan a ${student.display_name ?? student.student_number}`}
                            className="flex flex-wrap items-center justify-end gap-2"
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (selectedPlanId) {
                                assignMutation.mutate({ studentId: student.id, planId: selectedPlanId });
                              }
                            }}
                          >
                            <select
                              aria-label="Plan"
                              value={selectedPlanId}
                              onChange={(e) => setSelectedPlanId(e.target.value)}
                              className={`${inputClass} w-auto min-w-48`}
                              autoFocus
                            >
                              <option value="">Selecciona un plan…</option>
                              {activePlans.map(({ plan }) => (
                                <option key={plan.id} value={plan.id}>
                                  {plan.name} — {money(plan.total_amount)}
                                </option>
                              ))}
                            </select>
                            <button type="button" className={secondaryBtn} onClick={() => setAssigningStudentId(null)}>
                              Cancelar
                            </button>
                            <button type="submit" disabled={!selectedPlanId || assignMutation.isPending} className={primaryBtn}>
                              {assignMutation.isPending ? "Asignando…" : "Asignar"}
                            </button>
                          </form>
                        ) : confirmingUnassignId === student.id ? (
                          <div role="alertdialog" aria-label="Confirmar" className="flex flex-wrap items-center justify-end gap-2">
                            <span className="text-sm text-red-800">¿Quitar el plan?</span>
                            <button type="button" className={secondaryBtn} onClick={() => setConfirmingUnassignId(null)}>
                              Cancelar
                            </button>
                            <button type="button" onClick={() => unassignMutation.mutate(student.id)}
                              disabled={unassignMutation.isPending} className={dangerBtn}>
                              {unassignMutation.isPending ? "Quitando…" : "Sí, quitar"}
                            </button>
                          </div>
                        ) : (
                          <>
                            {student.has_payment_plan && (
                              <button type="button" onClick={() => setConfirmingUnassignId(student.id)} className={dangerGhostBtn}>
                                Quitar plan
                              </button>
                            )}
                            <button
                              type="button"
                              className={student.has_payment_plan ? secondaryBtn : primaryBtn}
                              disabled={activePlans.length === 0}
                              title={activePlans.length === 0 ? "No hay planes activos" : undefined}
                              onClick={() => {
                                setSelectedPlanId("");
                                assignMutation.reset();
                                setAssigningStudentId(student.id);
                              }}
                            >
                              {student.has_payment_plan ? "Cambiar plan" : "Asignar plan"}
                            </button>
                          </>
                        )}
                      </div>
                      {unassignMutation.isError && unassignMutation.variables === student.id && (
                        <div className="mt-2"><ErrorState error={unassignMutation.error} /></div>
                      )}
                      {assignMutation.isError && assignMutation.variables?.studentId === student.id && (
                        <div className="mt-2"><ErrorState error={assignMutation.error} /></div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-brand-100 px-4 py-2.5 text-xs text-brand-700 sm:px-5" role="status">
              Mostrando {rows.length} de {counts.all} alumnos
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
