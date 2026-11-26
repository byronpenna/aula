import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { EmptyState, ErrorState, LoadingState } from "../components/States";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import { EFFECTIVE_STATUS_CLASS, EFFECTIVE_STATUS_LABEL, PAYMENT_METHOD_LABEL } from "../lib/billing";
import { formatDateOnly } from "../lib/dates";
import { formatMoney } from "../lib/money";

interface FamilyStudent {
  id: string;
  display_name: string | null;
  student_number: string;
  school_name: string;
}

interface FamilyInstallment {
  id: string;
  due_date: string;
  amount: string;
  effective_status: string;
  receipt_id: string | null;
  paid_at: string | null;
}

interface FamilyYear {
  year_id: string;
  year_label: string;
  year_status: string;
  plan_name: string;
  outstanding_amount: string;
  overdue_amount: string;
  overdue_months: number;
  installments: FamilyInstallment[];
}

interface FamilyReceipt {
  id: string;
  student: FamilyStudent;
  paid_at: string;
  method: string;
  total: string;
  installments: { id: string; due_date: string; year_label: string; amount: string }[];
}

const tableCell = "px-3 py-2 text-left";
const linkClass = "focus-ring rounded text-sm font-medium text-brand-700 underline hover:text-brand-900";

function useFamilyPaymentRoute() {
  const { studentId, receiptId } = useParams<{ studentId: string; receiptId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { activeSchoolId, me } = useAuth();
  const schoolId = searchParams.get("school_id") ?? activeSchoolId;
  const params = { school_id: schoolId };
  const scope = ["family-payments", schoolId, me?.id, studentId];
  const path = `/family/students/${studentId}/payments`;
  const pagePath = `/students/${studentId}/payments`;
  const enabled = Boolean(studentId && schoolId && me);
  return { receiptId, searchParams, setSearchParams, params, scope, path, pagePath, enabled };
}

export function FamilyPaymentsPage() {
  const { searchParams, setSearchParams, params, scope, path, pagePath, enabled } = useFamilyPaymentRoute();
  const payments = useQuery({
    queryKey: [...scope, "overview"],
    queryFn: async ({ signal }) =>
      (await apiClient.get<{ student: FamilyStudent; years: FamilyYear[] }>(path, { params, signal })).data,
    enabled,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });

  if (payments.isLoading) return <LoadingState label="Cargando pagos…" />;
  if (payments.error) return <ErrorState error={payments.error} />;
  if (!payments.data) return null;

  const { student, years } = payments.data;
  const year = years.find((option) => option.year_id === searchParams.get("anio"))
    ?? years.find((option) => option.year_status === "active")
    ?? years[0];

  return (
    <div className="space-y-4">
      <Breadcrumbs items={[{ label: "Mis hijos", to: "/my-students" }, { label: "Pagos" }]} />
      <div>
        <h1 className="font-display text-2xl font-semibold text-brand-900">Pagos</h1>
        <p className="mt-1 text-sm text-slate-700">
          {student.display_name ?? "Alumno"} · Matrícula {student.student_number}
        </p>
      </div>
      {!year ? (
        <EmptyState title="Sin planes de pago registrados" />
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-semibold text-brand-900">{year.plan_name}</h2>
              <p className="text-sm text-slate-600">{student.school_name}</p>
            </div>
            <label className="block w-full max-w-xs text-xs font-medium text-slate-600 sm:w-auto">
              Año académico
              <select
                value={year.year_id}
                onChange={(event) => setSearchParams((previous) => {
                  const next = new URLSearchParams(previous);
                  next.set("anio", event.target.value);
                  return next;
                })}
                className="focus-ring mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
              >
                {years.map((option) => <option key={option.year_id} value={option.year_id}>{option.year_label}</option>)}
              </select>
            </label>
          </div>
          <dl className="grid gap-2 sm:grid-cols-3">
            {[
              ["Saldo pendiente", formatMoney(year.outstanding_amount)],
              ["Saldo vencido", formatMoney(year.overdue_amount)],
              ["Meses de atraso", year.overdue_months],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-brand-100 bg-white p-3">
                <dt className="text-sm text-slate-700">{label}</dt>
                <dd className="text-lg font-semibold tabular-nums text-brand-900">{value}</dd>
              </div>
            ))}
          </dl>
          {year.installments.length === 0 ? (
            <EmptyState title="Sin cuotas registradas para este año" />
          ) : (
            <section className="overflow-hidden rounded-xl border border-brand-100 bg-white">
              <h2 className="px-4 py-3 font-semibold text-brand-900">Cuotas y comprobantes</h2>
              <div className="overflow-x-auto">
                <table aria-label="Cuotas y comprobantes" className="w-full text-sm">
                  <thead className="bg-brand-50 text-brand-900">
                    <tr>{["Vencimiento", "Importe", "Estado", "Fecha de pago", "Comprobante"].map((label) => (
                      <th key={label} scope="col" className={tableCell}>{label}</th>
                    ))}</tr>
                  </thead>
                  <tbody className="divide-y divide-brand-50">
                    {year.installments.map((item) => {
                      const query = new URLSearchParams({ anio: year.year_id });
                      if (params.school_id) query.set("school_id", params.school_id);
                      return (
                        <tr key={item.id}>
                          <td className={`${tableCell} whitespace-nowrap`}>{formatDateOnly(item.due_date)}</td>
                          <td className={`${tableCell} whitespace-nowrap tabular-nums`}>{formatMoney(item.amount)}</td>
                          <td className={tableCell}>
                            <span className={`rounded-full px-2 py-0.5 text-xs ring-1 ring-inset whitespace-nowrap ${EFFECTIVE_STATUS_CLASS[item.effective_status]}`}>
                              {EFFECTIVE_STATUS_LABEL[item.effective_status]}
                            </span>
                          </td>
                          <td className={`${tableCell} whitespace-nowrap`}>{item.paid_at ? formatDateOnly(item.paid_at) : "—"}</td>
                          <td className={tableCell}>
                            {item.receipt_id ? (
                              <Link to={`${pagePath}/receipts/${item.receipt_id}?${query}`} className={linkClass}
                                aria-label={`Ver comprobante de la cuota del ${formatDateOnly(item.due_date)}`}>
                                Ver comprobante
                              </Link>
                            ) : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

export function FamilyReceiptPage() {
  const { receiptId, searchParams, params, scope, path, pagePath, enabled } = useFamilyPaymentRoute();
  const receipt = useQuery({
    queryKey: [...scope, "receipt", receiptId],
    queryFn: async ({ signal }) =>
      (await apiClient.get<FamilyReceipt>(`${path}/receipts/${receiptId}`, { params, signal })).data,
    enabled: enabled && Boolean(receiptId),
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const breadcrumbs = (
    <div className="print:hidden">
      <Breadcrumbs items={[
        { label: "Mis hijos", to: "/my-students" },
        { label: "Pagos", to: `${pagePath}?${searchParams}` },
        { label: "Comprobante" },
      ]} />
    </div>
  );
  if (receipt.isLoading) return <LoadingState label="Cargando comprobante…" />;
  if (receipt.error) return <>{breadcrumbs}<ErrorState error={receipt.error} /></>;
  if (!receipt.data) return null;

  const data = receipt.data;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {breadcrumbs}
      <article className="space-y-4 rounded-xl border border-brand-100 bg-white p-5 print:border-none print:text-black">
        <header>
          <p className="text-sm text-slate-600">{data.student.school_name}</p>
          <h1 className="font-display text-2xl font-semibold text-brand-900">Comprobante de pago</h1>
          <p className="break-all text-sm text-slate-600">Referencia {data.id}</p>
        </header>
        <dl className="grid grid-cols-2 gap-3 border-y border-brand-100 py-3 text-sm">
          <div><dt className="text-slate-600">Alumno</dt><dd>{data.student.display_name ?? "Sin nombre registrado"}</dd></div>
          <div><dt className="text-slate-600">Matrícula</dt><dd>{data.student.student_number}</dd></div>
          <div><dt className="text-slate-600">Fecha de pago</dt><dd>{formatDateOnly(data.paid_at)}</dd></div>
          <div><dt className="text-slate-600">Método</dt><dd>{PAYMENT_METHOD_LABEL[data.method] ?? data.method}</dd></div>
        </dl>
        <table aria-label="Cuotas pagadas" className="w-full text-sm">
          <thead className="bg-brand-50">
            <tr>{["Año", "Vencimiento de la cuota", "Importe"].map((label) => (
              <th key={label} scope="col" className={tableCell}>{label}</th>
            ))}</tr>
          </thead>
          <tbody className="divide-y divide-brand-50">
            {data.installments.map((item) => (
              <tr key={item.id} className="print:break-inside-avoid">
                <td className={tableCell}>{item.year_label}</td>
                <td className={tableCell}>{formatDateOnly(item.due_date)}</td>
                <td className={`${tableCell} tabular-nums`}>{formatMoney(item.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="border-t border-brand-100 pt-3 text-right font-semibold text-brand-900">
          Total pagado <span className="ml-2 tabular-nums">{formatMoney(data.total)}</span>
        </p>
      </article>
      <button
        type="button"
        onClick={() => window.print()}
        className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 print:hidden"
      >
        Imprimir o guardar como PDF
      </button>
    </div>
  );
}
