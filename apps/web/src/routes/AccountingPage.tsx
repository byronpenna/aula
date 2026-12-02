import { Link, useSearchParams } from "react-router-dom";
import { Fragment, useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../lib/apiClient";
import type {
  AcademicYear,
  EnrolledStudent,
  GradeLevel,
  Permissions,
  Section,
  StudentPaymentPlan,
} from "../lib/types";
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from "../components/States";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ChevronDownIcon, CloseIcon } from "../components/icons";
import { formatMoney as money, formatMonth } from "../lib/money";
import { EFFECTIVE_STATUS_CLASS, EFFECTIVE_STATUS_LABEL, PAYMENT_METHOD_LABEL } from "../lib/billing";

const inputClass =
  "focus-ring block min-h-10 w-full rounded-lg border border-brand-200 bg-white px-3 py-2 text-sm text-brand-900 shadow-xs hover:border-brand-300";
const labelClass = "mb-1.5 block text-sm font-medium text-brand-900";
const primaryBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-brand-800 px-4 text-sm font-semibold text-white shadow-sm hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-50";
const secondaryBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-brand-200 bg-white px-4 text-sm font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50";
const linkBtn =
  "focus-ring rounded-full px-2 py-1 text-xs font-medium text-brand-700 underline-offset-2 hover:bg-brand-50 hover:underline disabled:opacity-50 disabled:no-underline";
const dangerBtn =
  "focus-ring inline-flex min-h-9 items-center justify-center rounded-full bg-red-600 px-3 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60";

const dateFormat = new Intl.DateTimeFormat("es-SV", { day: "2-digit", month: "short", year: "numeric" });

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

type PlanFilter = "all" | "with" | "without";

// Contabilidad (sección nueva, permiso billing:manage): tabla de alumnos
// matriculados en un año, filtrable por grado/sección, con un cobro que puede
// cubrir varias mensualidades del mismo alumno a la vez — ver
// billing/service.py::record_payment_transaction. Esta página es la única parte
// administrativa que registra/anula pagos; "Planes de pago" (BillingAdminPage.tsx)
// solo define los planes, y la ficha del alumno (StudentDetailPage.tsx) es de
// solo lectura a propósito.
export function AccountingPage() {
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
  const grades = useQuery<GradeLevel[]>({
    queryKey: ["grade-levels"],
    queryFn: async () => (await apiClient.get("/grade-levels")).data,
  });
  const sections = useQuery<Section[]>({
    queryKey: ["sections"],
    queryFn: async () => (await apiClient.get("/sections")).data,
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const selectedYearId = searchParams.get("anio");
  const yearId =
    years.data?.find((year) => year.id === selectedYearId)?.id ||
    years.data?.find((y) => y.status === "active")?.id ||
    years.data?.[0]?.id ||
    "";
  const [gradeId, setGradeId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [search, setSearch] = useState("");
  const [planFilter, setPlanFilter] = useState<PlanFilter>("all");
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(null);
  const ids = { year: useId(), grade: useId(), section: useId(), search: useId() };

  const students = useQuery<EnrolledStudent[]>({
    queryKey: ["academic-years", yearId, "enrolled-students"],
    queryFn: async () => (await apiClient.get(`/academic-years/${yearId}/enrolled-students`)).data,
    enabled: Boolean(yearId),
  });

  if (isLoading) return <LoadingState label="Cargando…" />;
  if (error) return <ErrorState error={error} />;
  if (!permissions?.permissions.includes("billing:manage")) {
    return (
      <ForbiddenState message="Solo administración escolar o finanzas pueden ver Contabilidad." />
    );
  }

  const sectionsForYear = sections.data?.filter((s) => s.academic_year_id === yearId) ?? [];
  const sectionOptions = sectionsForYear.filter((s) => !gradeId || s.grade_level_id === gradeId);
  const sectionById = (id: string) => sections.data?.find((s) => s.id === id);
  const gradeById = (id: string) => grades.data?.find((g) => g.id === id);

  const byScope = (students.data ?? []).filter((student) => {
    if (sectionId) return student.section_id === sectionId;
    if (gradeId) {
      const section = sectionById(student.section_id);
      return section?.grade_level_id === gradeId;
    }
    return true;
  });
  const term = normalize(search.trim());
  const bySearch = byScope.filter(
    (student) => !term || normalize(`${student.display_name ?? ""} ${student.student_number}`).includes(term),
  );
  const counts = {
    all: bySearch.length,
    with: bySearch.filter((s) => s.has_payment_plan).length,
    without: bySearch.filter((s) => !s.has_payment_plan).length,
  };
  const filteredStudents = bySearch.filter((student) =>
    planFilter === "all" ? true : planFilter === "with" ? student.has_payment_plan : !student.has_payment_plan,
  );
  const hasFilters = Boolean(gradeId || sectionId || search || planFilter !== "all");

  const studentLabel = (student: EnrolledStudent) => student.display_name ?? "Sin nombre registrado";
  const planFilters: { key: PlanFilter; label: string }[] = [
    { key: "all", label: "Todos" },
    { key: "with", label: "Con plan" },
    { key: "without", label: "Sin plan" },
  ];

  return (
    <div className="space-y-6">
      <div>
        <Breadcrumbs items={[{ label: "Administración", to: "/admin" }, { label: "Contabilidad" }]} />
        <h1 className="font-display text-2xl font-bold text-brand-900">Contabilidad</h1>
        <p className="mt-1 max-w-2xl text-sm text-brand-700">
          Busca al alumno, selecciona las mensualidades y cobra en efectivo (con cálculo de vuelto) o con
          tarjeta. Los planes se definen en{" "}
          <Link to="/admin/billing" className="focus-ring rounded font-medium text-brand-800 underline underline-offset-2 hover:text-brand-900">
            Planes de pago
          </Link>
          .
        </p>
      </div>

      {years.data && years.data.length === 0 ? (
        <EmptyState
          title="Sin años académicos todavía"
          description="Crea un año académico desde Administración > Academia."
        />
      ) : (
        <section aria-label="Filtros" className="rounded-2xl border border-brand-100 bg-white p-4 shadow-sm sm:p-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1.5fr]">
            <div>
              <label htmlFor={ids.year} className={labelClass}>Año académico</label>
              <select
                id={ids.year}
                value={yearId}
                onChange={(e) => {
                  setSearchParams({ anio: e.target.value });
                  setSectionId("");
                  setExpandedStudentId(null);
                }}
                className={inputClass}
              >
                {years.data?.map((year) => (
                  <option key={year.id} value={year.id}>
                    {year.label}{year.status === "active" ? " (activo)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={ids.grade} className={labelClass}>Grado</label>
              <select
                id={ids.grade}
                value={gradeId}
                onChange={(e) => {
                  setGradeId(e.target.value);
                  setSectionId("");
                }}
                className={inputClass}
              >
                <option value="">Todos los grados</option>
                {grades.data?.map((grade) => (
                  <option key={grade.id} value={grade.id}>
                    {grade.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={ids.section} className={labelClass}>Sección</label>
              <select
                id={ids.section}
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                className={inputClass}
              >
                <option value="">Todas las secciones</option>
                {sectionOptions.map((section) => (
                  <option key={section.id} value={section.id}>
                    {section.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={ids.search} className={labelClass}>Buscar alumno</label>
              <div className="relative">
                <input id={ids.search} type="search" value={search} onChange={(e) => setSearch(e.target.value)}
                  placeholder="Nombre o número de matrícula" className={`${inputClass} pr-9`} />
                {search && (
                  <button type="button" aria-label="Limpiar búsqueda" onClick={() => setSearch("")}
                    className="focus-ring absolute inset-y-0 right-1 my-auto grid size-8 place-items-center rounded-full text-brand-600 hover:bg-brand-50">
                    <CloseIcon className="size-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-brand-100 pt-4">
            <div role="group" aria-label="Filtrar por plan" className="inline-flex gap-1 rounded-full border border-brand-100 bg-brand-50/60 p-1">
              {planFilters.map(({ key, label }) => (
                <button key={key} type="button" aria-pressed={planFilter === key} onClick={() => setPlanFilter(key)}
                  className={`focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium ${
                    planFilter === key ? "bg-brand-800 text-white shadow-sm" : "text-brand-700 hover:bg-white"
                  }`}>
                  {label}
                  <span className={`rounded-full px-1.5 text-xs tabular-nums ${planFilter === key ? "bg-white/20" : "bg-white text-brand-800"}`}>
                    {counts[key]}
                  </span>
                </button>
              ))}
            </div>
            {hasFilters && (
              <button type="button" className={linkBtn} onClick={() => {
                setGradeId("");
                setSectionId("");
                setSearch("");
                setPlanFilter("all");
              }}>
                Quitar filtros
              </button>
            )}
          </div>
        </section>
      )}

      {students.isLoading && <LoadingState label="Cargando alumnos…" />}
      {students.error && <ErrorState error={students.error} />}
      {students.data && filteredStudents.length === 0 && (
        <EmptyState
          title={students.data.length === 0 ? "Sin alumnos matriculados" : "Ningún alumno coincide"}
          description={students.data.length === 0
            ? "Matricula alumnos en este año desde Administración > Academia > Inscripciones."
            : "Prueba con otro nombre o quita alguno de los filtros."}
        />
      )}
      {filteredStudents.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-brand-100 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Alumnos matriculados para cobro</caption>
              <thead className="bg-brand-50 text-xs font-semibold text-brand-900">
                <tr>
                  <th scope="col" className="px-4 py-3 sm:px-5">Alumno</th>
                  <th scope="col" className="px-4 py-3">Grado y sección</th>
                  <th scope="col" className="px-4 py-3">Plan</th>
                  <th scope="col" className="px-4 py-3 text-right sm:px-5"><span className="sr-only">Acciones</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {filteredStudents.map((student) => {
                  const section = sectionById(student.section_id);
                  const grade = section ? gradeById(section.grade_level_id) : undefined;
                  const isExpanded = expandedStudentId === student.id;
                  const panelId = `payment-panel-${student.id}`;
                  return (
                    <Fragment key={student.id}>
                      <tr className={isExpanded ? "bg-brand-50/70" : "hover:bg-brand-50/40"}>
                        <th scope="row" className="px-4 py-3 font-normal sm:px-5">
                          <span className="block font-medium text-brand-900">{studentLabel(student)}</span>
                          <span className="block text-xs text-brand-600 tabular-nums">N.º {student.student_number}</span>
                        </th>
                        <td className="px-4 py-3 text-brand-800">
                          {grade?.name ?? "—"}
                          {section && <span className="text-brand-600"> · {section.name}</span>}
                        </td>
                        <td className="px-4 py-3">
                          {student.has_payment_plan ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">
                              <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />Asignado
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-inset ring-slate-200">
                              <span aria-hidden="true" className="size-1.5 rounded-full bg-slate-400" />Sin plan
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right sm:px-5">
                          {student.has_payment_plan ? (
                            <button
                              type="button"
                              className={isExpanded ? secondaryBtn : primaryBtn}
                              aria-expanded={isExpanded}
                              aria-controls={panelId}
                              aria-label={`${isExpanded ? "Cerrar cobro" : "Cobrar"} · ${studentLabel(student)}`}
                              onClick={() => setExpandedStudentId(isExpanded ? null : student.id)}
                            >
                              {isExpanded ? "Cerrar" : "Cobrar"}
                              <ChevronDownIcon className={`size-4 motion-safe:transition-transform ${isExpanded ? "rotate-180" : ""}`} />
                            </button>
                          ) : (
                            <Link to="/admin/billing" className="focus-ring rounded text-sm font-medium text-brand-700 underline underline-offset-2 hover:text-brand-900">
                              Asignar plan
                            </Link>
                          )}
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr id={panelId} className="bg-brand-50/70">
                          <td colSpan={4} className="px-4 pb-5 pt-1 sm:px-5">
                            <StudentPaymentPanel yearId={yearId} studentId={student.id} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="border-t border-brand-100 px-4 py-2.5 text-xs text-brand-700 sm:px-5" role="status">
            Mostrando {filteredStudents.length} de {students.data?.length ?? 0} alumnos matriculados
          </p>
        </div>
      )}
    </div>
  );
}

interface Receipt { count: number; total: number; method: "cash" | "card"; change: number | null }

// Panel de cobro de un alumno puntual: selecciona una o varias mensualidades
// pendientes y las cobra en una sola transacción (POST /payment-transactions).
// En efectivo pide el monto recibido para calcular el vuelto; con tarjeta pide el
// número de autorización — ambos validados también en el backend.
function StudentPaymentPanel({ yearId, studentId }: { yearId: string; studentId: string }) {
  const queryClient = useQueryClient();
  const queryKey = ["academic-years", yearId, "students", studentId, "payment-plan"];
  const { data, isLoading, error } = useQuery<StudentPaymentPlan | null>({
    queryKey,
    queryFn: async () =>
      (await apiClient.get(`/academic-years/${yearId}/students/${studentId}/payment-plan`)).data,
  });

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [method, setMethod] = useState<"cash" | "card">("cash");
  const [authorizationNumber, setAuthorizationNumber] = useState("");
  const [amountTendered, setAmountTendered] = useState("");
  const [confirmingVoidId, setConfirmingVoidId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const inputId = useId();

  const invalidate = () => queryClient.invalidateQueries({ queryKey });

  const payMutation = useMutation({
    mutationFn: async () =>
      (
        await apiClient.post("/payment-transactions", {
          student_installment_ids: selectedIds,
          method,
          authorization_number: method === "card" ? authorizationNumber : undefined,
          amount_tendered: method === "cash" ? amountTendered : undefined,
        })
      ).data,
    onSuccess: () => {
      setReceipt({
        count: selectedIds.length,
        total: selectedTotal,
        method,
        change: method === "cash" ? Number(amountTendered) - selectedTotal : null,
      });
      invalidate();
      setSelectedIds([]);
      setAuthorizationNumber("");
      setAmountTendered("");
    },
  });

  const voidMutation = useMutation({
    mutationFn: async (installmentId: string) =>
      (await apiClient.delete(`/student-installments/${installmentId}/payments`)).data,
    onSuccess: () => {
      setConfirmingVoidId(null);
      invalidate();
    },
  });

  function toggle(installmentId: string) {
    setReceipt(null);
    setSelectedIds((ids) =>
      ids.includes(installmentId) ? ids.filter((id) => id !== installmentId) : [...ids, installmentId],
    );
  }

  const installments = data?.installments ?? [];
  const unpaid = installments.filter((i) => i.effective_status !== "paid");
  const overdue = unpaid.filter((i) => i.effective_status === "overdue");
  const selectedTotal = unpaid
    .filter((i) => selectedIds.includes(i.id))
    .reduce((sum, i) => sum + Number(i.amount), 0);

  if (isLoading) return <LoadingState label="Cargando mensualidades…" />;
  if (error) return <ErrorState error={error} />;
  if (!data) {
    return <p className="rounded-xl bg-white p-4 text-sm text-brand-700">Este alumno no tiene un plan activo en este año.</p>;
  }

  const paidCount = installments.length - unpaid.length;
  const tenderedNumber = Number(amountTendered || 0);
  const change = amountTendered ? tenderedNumber - selectedTotal : null;
  const canSubmit =
    selectedIds.length > 0 &&
    (method === "card" ? authorizationNumber.trim().length > 0 : Boolean(amountTendered) && tenderedNumber >= selectedTotal);
  const overdueAmount = Number(data.overdue_amount);

  return (
    <div className="space-y-4">
      <dl className="grid gap-3 rounded-xl border border-brand-100 bg-white p-4 sm:grid-cols-4">
        <div>
          <dt className="text-xs font-medium text-brand-700">Plan</dt>
          <dd className="mt-0.5 font-semibold text-brand-900">{data.payment_plan_name}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-brand-700">Cuotas pagadas</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-brand-900">{paidCount} de {installments.length}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-brand-700">Saldo pendiente</dt>
          <dd className="mt-0.5 font-semibold tabular-nums text-brand-900">{money(data.outstanding_amount)}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-brand-700">En mora</dt>
          <dd className={`mt-0.5 font-semibold tabular-nums ${overdueAmount > 0 ? "text-red-700" : "text-brand-900"}`}>
            {money(data.overdue_amount)}
            {data.overdue_months > 0 && (
              <span className="ml-1 text-xs font-normal">({data.overdue_months} {data.overdue_months === 1 ? "mes" : "meses"})</span>
            )}
          </dd>
        </div>
      </dl>

      {receipt && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <p>
            <span className="font-semibold">Cobro registrado:</span> {receipt.count}{" "}
            {receipt.count === 1 ? "mensualidad" : "mensualidades"} por {money(receipt.total)} con{" "}
            {PAYMENT_METHOD_LABEL[receipt.method].toLowerCase()}
            {receipt.change !== null && <> · vuelto <span className="font-semibold">{money(receipt.change)}</span></>}.
          </p>
          <button type="button" aria-label="Cerrar aviso" onClick={() => setReceipt(null)}
            className="focus-ring grid size-8 place-items-center rounded-full hover:bg-emerald-100">
            <CloseIcon className="size-4" />
          </button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_20rem]">
        <div role="group" aria-labelledby={`${inputId}-list`} className="min-w-0 rounded-xl border border-brand-100 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 px-4 py-3">
            <h3 id={`${inputId}-list`} className="text-sm font-semibold text-brand-900">Mensualidades</h3>
            {unpaid.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {overdue.length > 0 && (
                  <button type="button" className={linkBtn} onClick={() => { setReceipt(null); setSelectedIds(overdue.map((i) => i.id)); }}>
                    Seleccionar en mora ({overdue.length})
                  </button>
                )}
                <button type="button" className={linkBtn} onClick={() => { setReceipt(null); setSelectedIds(unpaid.map((i) => i.id)); }}>
                  Todas las pendientes
                </button>
                {selectedIds.length > 0 && (
                  <button type="button" className={linkBtn} onClick={() => setSelectedIds([])}>Limpiar</button>
                )}
              </div>
            )}
          </div>
          <ul className="divide-y divide-brand-100">
            {installments.map((installment) => {
              const paid = installment.effective_status === "paid";
              const checked = selectedIds.includes(installment.id);
              const checkboxId = `${inputId}-${installment.id}`;
              return (
                <li key={installment.id}
                  className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 text-sm ${checked ? "bg-brand-50" : ""}`}>
                  {paid ? (
                    <span className="inline-block size-4" aria-hidden="true" />
                  ) : (
                    <input id={checkboxId} type="checkbox" checked={checked} onChange={() => toggle(installment.id)}
                      className="focus-ring size-4 rounded accent-brand-700" />
                  )}
                  <label htmlFor={paid ? undefined : checkboxId}
                    className={`flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 ${paid ? "" : "cursor-pointer"}`}>
                    <span className="w-20 font-medium capitalize text-brand-900">{formatMonth(installment.due_date)}</span>
                    <span className="w-24 tabular-nums text-brand-800">{money(installment.amount)}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${EFFECTIVE_STATUS_CLASS[installment.effective_status]}`}>
                      {EFFECTIVE_STATUS_LABEL[installment.effective_status]}
                    </span>
                    {installment.payment && (
                      <span className="text-xs text-brand-600">
                        {PAYMENT_METHOD_LABEL[installment.payment.method]}
                        {installment.payment.authorization_number && ` · Aut. ${installment.payment.authorization_number}`}
                        {" · "}{dateFormat.format(new Date(installment.payment.paid_at))}
                      </span>
                    )}
                  </label>
                  {installment.payment && (
                    confirmingVoidId === installment.id ? (
                      <span role="alertdialog" aria-label="Confirmar anulación" className="ml-auto flex flex-wrap items-center gap-2">
                        <span className="text-xs text-red-800">¿Anular este pago?</span>
                        <button type="button" className={linkBtn} onClick={() => setConfirmingVoidId(null)}>Cancelar</button>
                        <button type="button" className={dangerBtn} disabled={voidMutation.isPending}
                          onClick={() => voidMutation.mutate(installment.id)}>
                          {voidMutation.isPending ? "Anulando…" : "Sí, anular"}
                        </button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => setConfirmingVoidId(installment.id)}
                        className="focus-ring ml-auto rounded-full px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50">
                        Anular pago
                      </button>
                    )
                  )}
                </li>
              );
            })}
          </ul>
          {voidMutation.isError && <div className="p-3"><ErrorState error={voidMutation.error} /></div>}
        </div>

        {unpaid.length > 0 ? (
          <form
            aria-label="Registrar cobro"
            className="flex flex-col gap-4 self-start rounded-xl border border-brand-100 bg-white p-4 shadow-sm lg:sticky lg:top-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSubmit) payMutation.mutate();
            }}
          >
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-brand-700">Total a cobrar</p>
              <p className="font-display text-3xl font-semibold tabular-nums text-brand-900">{money(selectedTotal)}</p>
              <p className="text-xs text-brand-700">
                {selectedIds.length === 0
                  ? "Selecciona una o más mensualidades."
                  : `${selectedIds.length} ${selectedIds.length === 1 ? "mensualidad seleccionada" : "mensualidades seleccionadas"}`}
              </p>
            </div>

            <div role="radiogroup" aria-label="Método de pago" className="grid grid-cols-2 gap-1 rounded-full border border-brand-100 bg-brand-50/60 p-1">
              {(["cash", "card"] as const).map((value) => (
                <button key={value} type="button" role="radio" aria-checked={method === value} onClick={() => setMethod(value)}
                  className={`focus-ring min-h-9 rounded-full text-sm font-medium ${
                    method === value ? "bg-brand-800 text-white shadow-sm" : "text-brand-700 hover:bg-white"
                  }`}>
                  {PAYMENT_METHOD_LABEL[value]}
                </button>
              ))}
            </div>

            {method === "card" ? (
              <div>
                <label htmlFor={`${inputId}-auth`} className={labelClass}>Número de autorización</label>
                <input id={`${inputId}-auth`} value={authorizationNumber} autoComplete="off"
                  onChange={(e) => setAuthorizationNumber(e.target.value)} className={`${inputClass} tabular-nums`} />
              </div>
            ) : (
              <div>
                <div className="flex items-baseline justify-between">
                  <label htmlFor={`${inputId}-cash`} className={labelClass}>Monto recibido</label>
                  {selectedTotal > 0 && (
                    <button type="button" className={linkBtn} onClick={() => setAmountTendered(selectedTotal.toFixed(2))}>
                      Monto exacto
                    </button>
                  )}
                </div>
                <div className="relative">
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-brand-600">$</span>
                  <input id={`${inputId}-cash`} type="number" step="0.01" min="0" inputMode="decimal" placeholder="0.00"
                    value={amountTendered} onChange={(e) => setAmountTendered(e.target.value)}
                    aria-describedby={`${inputId}-change`}
                    className={`${inputClass} pl-7 tabular-nums`} />
                </div>
                <p id={`${inputId}-change`} aria-live="polite"
                  className={`mt-2 flex items-baseline justify-between rounded-lg px-3 py-2 text-sm ${
                    change !== null && change < 0 ? "bg-red-50 text-red-800" : "bg-brand-50 text-brand-800"
                  }`}>
                  {change !== null && change < 0 ? (
                    <span className="font-medium">Faltan {money(-change)}</span>
                  ) : (
                    <>
                      <span>Vuelto</span>
                      <span className="font-display text-lg font-semibold tabular-nums text-brand-900">
                        {change === null ? "—" : money(change)}
                      </span>
                    </>
                  )}
                </p>
              </div>
            )}

            {payMutation.isError && <ErrorState error={payMutation.error} />}
            <button type="submit" disabled={!canSubmit || payMutation.isPending} className={`${primaryBtn} w-full`}>
              {payMutation.isPending
                ? "Registrando…"
                : selectedIds.length > 0 ? `Cobrar ${money(selectedTotal)}` : "Cobrar"}
            </button>
          </form>
        ) : (
          <div className="self-start rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            <p className="font-semibold">Al día</p>
            <p className="mt-1">Todas las mensualidades de este plan están pagadas.</p>
          </div>
        )}
      </div>
    </div>
  );
}
