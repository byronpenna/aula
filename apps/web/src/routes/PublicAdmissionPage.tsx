import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { AdmissionFormFields } from "../components/AdmissionFormFields";
import { ApiError } from "../lib/apiClient";
import {
  emptyForm,
  fetchPublicLink,
  folioLabel,
  money,
  submitPublicAdmission,
  validateForm,
  type AdmissionForm,
} from "../lib/admissions";

// Fuera de <AppShell> a propósito: la abren madres, padres o representantes sin
// cuenta en el aula, desde el enlace que les manda el colegio. Lo que envían
// queda "Pendiente de revisión" hasta que el personal lo verifica.

export function PublicAdmissionPage() {
  const { token = "" } = useParams();
  const link = useQuery({
    queryKey: ["public-admission-link", token],
    queryFn: () => fetchPublicLink(token),
  });
  const [form, setForm] = useState<AdmissionForm>(emptyForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const submit = useMutation({ mutationFn: () => submitPublicAdmission(token, form) });
  const fee = link.data?.enrollment_fee ?? null;

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const found = validateForm(form, link.data?.catalog);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>("[aria-invalid='true']")?.scrollIntoView({ block: "center" });
        document.querySelector<HTMLElement>("input[aria-invalid='true']")?.focus({ preventScroll: true });
      });
      return;
    }
    submit.mutate();
  }

  return (
    <div className="min-h-dvh bg-brand-50">
      <header className="border-b border-brand-100 bg-white">
        <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-4">
          <img src="/img/logo.jpg" alt="" width={48} height={48} className="size-12 rounded-full object-cover" />
          <div>
            <p className="font-display text-lg font-bold leading-tight text-brand-900">
              {link.data?.school_name || "Colegio Coronel Francisco Linares"}
            </p>
            <p className="text-sm text-brand-700">
              Solicitud de matrícula {link.data?.school_year ?? ""}
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-6 sm:py-8">
        {link.isLoading && <p role="status" className="text-brand-700">Cargando formulario…</p>}

        {link.error && (
          <Notice tone="error" title="Este enlace no está disponible">
            {link.error instanceof ApiError && link.error.status === 0
              ? "No se pudo conectar con el colegio. Revise su conexión e intente de nuevo."
              : "El enlace de matrícula no existe, venció o fue desactivado. Solicite uno nuevo al colegio."}
          </Notice>
        )}

        {submit.isSuccess && submit.data && (
          <Notice tone="success" title="¡Solicitud enviada!">
            <p>
              Su ficha quedó registrada con el número <strong className="tabular-nums">{folioLabel(submit.data.folio)}</strong>.
              El colegio revisará la información y se comunicará con usted al celular indicado.
            </p>
            <p className="mt-2">
              La matrícula se completa cuando el colegio verifica los datos y recibe la documentación.
              Guarde este número para cualquier consulta.
            </p>
            <PaymentNotice fee={fee} className="mt-4" />
          </Notice>
        )}

        {link.data && !submit.isSuccess && (
          <form noValidate onSubmit={handleSubmit} className="space-y-5">
            <div className="rounded-2xl border border-brand-100 bg-white p-4 text-sm text-slate-700 sm:p-6">
              <h1 className="font-display text-2xl font-bold text-brand-900">Solicitud de matrícula {link.data.school_year}</h1>
              <p className="mt-2">
                Complete los datos del estudiante y de su familia. Los campos con <span className="text-red-700">*</span> son
                obligatorios. Seleccione un solo tipo de bachillerato.
              </p>
              <p className="mt-2">
                Al enviar, el colegio revisará la información antes de confirmar la matrícula.
              </p>
              <PaymentNotice fee={fee} className="mt-4" />
            </div>

            <AdmissionFormFields value={form} onChange={setForm} catalog={link.data.catalog} errors={errors}
              disabled={submit.isPending} />

            {Object.keys(errors).length > 0 && (
              <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
                Faltan {Object.keys(errors).length} dato(s) obligatorio(s). Revise los campos marcados en rojo.
              </p>
            )}
            {submit.isError && (
              <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
                {submit.error instanceof ApiError && submit.error.status === 422
                  ? "Algunos datos no son válidos. Revise las fechas, correos y opciones seleccionadas."
                  : submit.error instanceof Error
                    ? submit.error.message
                    : "No se pudo enviar la solicitud. Intente de nuevo."}
              </p>
            )}

            <div className="flex justify-end">
              <button type="submit" disabled={submit.isPending}
                className="focus-ring min-h-12 rounded-lg bg-brand-600 px-6 text-base font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
                {submit.isPending ? "Enviando…" : "Enviar solicitud"}
              </button>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}

/** La solicitud solo se aprueba con la matrícula cancelada en el colegio. */
function PaymentNotice({ fee, className = "" }: { fee: string | null; className?: string }) {
  return (
    <div className={`flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 ${className}`}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
        className="mt-0.5 size-5 shrink-0 text-amber-700">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      </svg>
      <div className="text-sm">
        <p className="font-semibold">
          Pago de matrícula{fee ? `: ${money(fee)}` : ""}
        </p>
        <p className="mt-1">
          Para que su matrícula sea aprobada debe cancelar la matrícula{fee ? ` de ${money(fee)}` : ""} en
          el colegio, en efectivo o con tarjeta. Mientras no se registre el pago, la solicitud queda pendiente.
        </p>
      </div>
    </div>
  );
}

function Notice({ tone, title, children }: { tone: "error" | "success"; title: string; children: ReactNode }) {
  const classes =
    tone === "success" ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-amber-300 bg-amber-50 text-amber-900";
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-2xl border p-6 ${classes}`}>
      <h1 className="font-display text-xl font-semibold">{title}</h1>
      <div className="mt-2 text-sm">{children}</div>
    </div>
  );
}
