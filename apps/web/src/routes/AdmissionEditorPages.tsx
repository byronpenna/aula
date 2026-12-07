import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { EnrollmentPaymentFields, useEnrollmentOptions } from "../components/AdmissionEnrollment";
import { AdmissionFormFields, FormSection, SchoolUseFields, type ReviewFlags } from "../components/AdmissionFormFields";
import { ScannedPagesPanel } from "../components/ScannedPagesPanel";
import type { ScanDraft } from "../lib/admissionOcr";
import { AdmissionRecordsPanel, ApprovalPreviewPanel } from "../components/AdmissionRecords";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ErrorState, LoadingState } from "../components/States";
import { useAdmissionCatalog } from "../lib/useAdmissionCatalog";
import { useAuth } from "../context/AuthContext";
import {
  STATUS_CLASSES,
  STATUS_LABELS,
  admissionsApi,
  defaultSchoolYear,
  emptyEnrollment,
  emptyForm,
  emptySchoolUse,
  folioLabel,
  formFromServer,
  money,
  schoolUseFromServer,
  validateEnrollment,
  validateForm,
  type AdmissionDetail,
  type EnrollmentDraft,
  type ApprovalPreview,
  type AdmissionForm,
  type CatalogTrack,
  type SchoolUse,
} from "../lib/admissions";

const dateTimeFormat = new Intl.DateTimeFormat("es-SV", { dateStyle: "medium", timeStyle: "short" });

function focusFirstError() {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>("[aria-invalid='true']")?.scrollIntoView({ block: "center" });
    document.querySelector<HTMLElement>("input[aria-invalid='true']")?.focus({ preventScroll: true });
  });
}

/** Matrícula interna: la llena el personal en el colegio y queda aprobada al guardar. */
export function AdmissionNewPage() {
  const navigate = useNavigate();
  const client = useQueryClient();
  // Ficha escaneada (ver AdmissionScanPage): precarga el formulario.
  const scan = (useLocation().state as { scan?: ScanDraft } | null)?.scan;
  const [schoolYear, setSchoolYear] = useState(String(defaultSchoolYear()));
  const [form, setForm] = useState<AdmissionForm>(() => (scan ? formFromServer(scan.form) : emptyForm()));
  const [schoolUse, setSchoolUse] = useState<SchoolUse>(() => {
    const base = scan ? schoolUseFromServer(scan.school_use) : emptySchoolUse();
    return { ...base, enrollment_date: base.enrollment_date || new Date().toLocaleDateString("en-CA") };
  });
  const [flagged, setFlagged] = useState<ReadonlySet<string>>(() => new Set(scan?.uncertain ?? []));
  const review: ReviewFlags = {
    flagged,
    onReviewed: (path) => setFlagged((current) => {
      const next = new Set(current);
      next.delete(path);
      return next;
    }),
  };
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [enrollment, setEnrollment] = useState<EnrollmentDraft>(emptyEnrollment);
  const [enrollmentErrors, setEnrollmentErrors] = useState<Record<string, string>>({});
  const catalog = useAdmissionCatalog();
  const options = useEnrollmentOptions(Number(schoolYear));
  const fee = options.data?.plans.find((plan) => plan.id === enrollment.payment_plan_id)?.enrollment_fee;
  const save = useMutation({
    mutationFn: () => admissionsApi.createInternal(Number(schoolYear), form, schoolUse, enrollment),
    onSuccess: async (created) => {
      await client.invalidateQueries({ queryKey: ["admissions"] });
      navigate(`/admin/matricula/${created.id}`, { replace: true, state: { created: true } });
    },
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const found = validateForm(form, catalog.data);
    const foundEnrollment = validateEnrollment(enrollment, options.data);
    setErrors(found);
    setEnrollmentErrors(foundEnrollment);
    if (Object.keys(found).length + Object.keys(foundEnrollment).length > 0) return focusFirstError();
    save.mutate();
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-5">
      <Breadcrumbs items={[
        { label: "Administración", to: "/admin" },
        { label: "Matrícula", to: "/admin/matricula" },
        { label: "Nueva matrícula" },
      ]} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Nueva matrícula</h1>
          <p className="mt-1 text-sm text-slate-700">
            Ficha llenada en el colegio: queda aprobada al guardarla, con usted como responsable de la revisión.
          </p>
          {!scan && (
            <Link to="/admin/matricula/escanear" className="mt-1 inline-block text-sm font-medium text-brand-700 underline">
              ¿Tiene la ficha en papel? Escanéela para llenar el formulario
            </Link>
          )}
        </div>
        <label className="text-sm font-medium text-slate-800">
          Año lectivo
          <input type="number" min={2000} max={2100} value={schoolYear}
            onChange={(event) => {
              setSchoolYear(event.target.value);
              // Secciones y planes son de cada año: se vuelven a elegir.
              setEnrollment((current) => ({ ...current, section_id: "", payment_plan_id: "" }));
            }}
            className="focus-ring mt-1 block min-h-11 w-28 rounded-lg border border-slate-300 bg-white px-3 text-sm tabular-nums" />
        </label>
      </header>

      {scan && (
        <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-semibold">Datos leídos de la ficha escaneada ({scan.fields_read} datos)</p>
          <p className="mt-1">
            Compare cada sección con la imagen y corrija lo que haga falta antes de guardar.
            {flagged.size > 0
              ? ` Quedan ${flagged.size} dato(s) con lectura dudosa, resaltados en amarillo.`
              : " No quedan datos marcados como dudosos."}
          </p>
        </div>
      )}
      <div className={scan ? "grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_26rem]" : ""}>
        <div className="min-w-0 space-y-5">
          {catalog.isLoading && <LoadingState />}
          {catalog.error && <ErrorState error={catalog.error} />}
          {catalog.data && (
            <AdmissionFormFields value={form} onChange={setForm} catalog={catalog.data} errors={errors}
              disabled={save.isPending} review={review} />
          )}
          <SchoolUseFields value={schoolUse} onChange={setSchoolUse} disabled={save.isPending} review={review} />
        </div>
        {scan && <ScannedPagesPanel pages={scan.pages} />}
      </div>
      <FormSection number="" title="Inscripción y pago de la matrícula"
        description="Obligatorio: al guardar, el estudiante queda inscrito en la sección, con el plan de pagos asignado y la matrícula cobrada en Contabilidad.">
        <div className="sm:col-span-2 lg:col-span-3">
          {options.isLoading && <LoadingState />}
          {options.error && <ErrorState error={options.error} />}
          {options.data && (
            <EnrollmentPaymentFields value={enrollment} onChange={setEnrollment} options={options.data}
              errors={enrollmentErrors} disabled={save.isPending} />
          )}
        </div>
      </FormSection>

      {Object.keys(errors).length + Object.keys(enrollmentErrors).length > 0 && (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          Faltan {Object.keys(errors).length + Object.keys(enrollmentErrors).length} dato(s) obligatorio(s). Revise los campos marcados en rojo.
        </p>
      )}
      {save.isError && <ErrorState error={save.error} />}
      <div className="sticky bottom-0 -mx-1 flex justify-end gap-2 border-t border-brand-100 bg-brand-50/95 px-1 py-3 backdrop-blur">
        <button type="button" className="admin-row-action" onClick={() => navigate("/admin/matricula")}>Cancelar</button>
        <button type="submit" disabled={save.isPending}
          className="focus-ring min-h-11 rounded-lg bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
          {save.isPending ? "Guardando…" : fee ? `Guardar y cobrar ${money(fee)}` : "Guardar matrícula"}
        </button>
      </div>
    </form>
  );
}

/** Detalle de una solicitud: revisión, corrección de datos y aprobación o rechazo. */
export function AdmissionDetailPage() {
  const { admissionId = "" } = useParams();
  const { activeSchoolId } = useAuth();
  const detail = useQuery({
    queryKey: ["admission", activeSchoolId, admissionId],
    queryFn: () => admissionsApi.get(admissionId),
  });
  const catalog = useAdmissionCatalog();
  if (detail.isLoading || catalog.isLoading) return <LoadingState />;
  if (detail.error || catalog.error) return <ErrorState error={detail.error ?? catalog.error} />;
  if (!detail.data || !catalog.data) return null;
  // key: al aprobar/guardar, el servidor devuelve la versión nueva y el editor se
  // reinicia con ella en vez de conservar un borrador local desfasado.
  return (
    <AdmissionReview key={`${detail.data.id}-${detail.data.status}`} application={detail.data}
      catalog={catalog.data} />
  );
}

function AdmissionReview({ application, catalog }: { application: AdmissionDetail; catalog: CatalogTrack[] }) {
  const client = useQueryClient();
  const { activeSchoolId } = useAuth();
  const [form, setForm] = useState<AdmissionForm>(() => formFromServer(application.form));
  const [schoolUse, setSchoolUse] = useState<SchoolUse>(() => {
    const value = schoolUseFromServer(application.school_use);
    if (application.status === "pending_review" && !value.enrollment_date) {
      value.enrollment_date = new Date().toLocaleDateString("en-CA");
    }
    return value;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [enrollment, setEnrollment] = useState<EnrollmentDraft>(emptyEnrollment);
  const [enrollmentErrors, setEnrollmentErrors] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const editable = application.status !== "rejected";
  const pending = application.status === "pending_review";
  const options = useEnrollmentOptions(pending ? application.school_year : Number.NaN);
  const fee = options.data?.plans.find((plan) => plan.id === enrollment.payment_plan_id)?.enrollment_fee;

  async function refresh(updated: AdmissionDetail, text: string) {
    client.setQueryData(["admission", activeSchoolId, application.id], updated);
    await client.invalidateQueries({ queryKey: ["admissions"] });
    setDirty(false);
    setMessage(text);
  }

  const save = useMutation({
    mutationFn: () => admissionsApi.update(application.id, form, schoolUse),
    onSuccess: (updated) => {
      setForm(formFromServer(updated.form));
      return refresh(updated, "Cambios guardados.");
    },
  });
  // Al aprobar se guardan primero las correcciones al formulario, si las hay,
  // para que lo aprobado sea exactamente lo que el revisor ve en pantalla.
  const approve = useMutation({
    mutationFn: async () => {
      if (dirty) await admissionsApi.update(application.id, form, schoolUse);
      return admissionsApi.approve(application.id, schoolUse, notes, enrollment);
    },
    onSuccess: (updated) => refresh(updated, "Matrícula aprobada."),
  });
  const reject = useMutation({
    mutationFn: () => admissionsApi.reject(application.id, notes.trim()),
    onSuccess: (updated) => refresh(updated, "Solicitud rechazada."),
  });
  // Antes de aprobar se muestra qué registros se crearán en Alumnos y Tutores,
  // calculado con lo que hay en pantalla. Cualquier cambio a la ficha la descarta.
  const [preview, setPreview] = useState<ApprovalPreview | null>(null);
  const previewQuery = useMutation({
    mutationFn: () => admissionsApi.approvalPreview(application.id, form, schoolUse),
    onSuccess: (data) => {
      setPreview(data);
      requestAnimationFrame(() =>
        document.getElementById("approval-decision")?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
    },
  });
  const addStudent = useMutation({
    mutationFn: () => admissionsApi.addStudent(application.id),
    onSuccess: (updated) => refresh(updated, "Alumno y tutor registrados en Alumnos y Tutores."),
  });
  const busy =
    save.isPending || approve.isPending || reject.isPending || addStudent.isPending || previewQuery.isPending;

  function checkForm() {
    const found = validateForm(form, catalog);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      focusFirstError();
      return false;
    }
    return true;
  }

  const student = `${application.student_first_names} ${application.student_last_names}`;

  return (
    <div className="space-y-5">
      <Breadcrumbs items={[
        { label: "Administración", to: "/admin" },
        { label: "Matrícula", to: "/admin/matricula" },
        { label: `Ficha ${folioLabel(application.folio)}` },
      ]} />
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold tabular-nums text-brand-700">
            Ficha N.º {folioLabel(application.folio)} · Matrícula {application.school_year}
          </p>
          <h1 className="font-display text-2xl font-bold">{student}</h1>
          <p className="mt-1 text-sm text-slate-700">
            {application.source === "public"
              ? `Enviada por la familia${application.link_label ? ` desde el enlace “${application.link_label}”` : ""}`
              : `Registrada en el colegio${application.created_by_name ? ` por ${application.created_by_name}` : ""}`}
            {" · "}{dateTimeFormat.format(new Date(application.created_at))}
          </p>
        </div>
        <span className={`inline-flex rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset ${STATUS_CLASSES[application.status]}`}>
          {STATUS_LABELS[application.status]}
        </span>
      </header>

      {pending && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">Verifique la información antes de aprobar</p>
          <p className="mt-1">
            Compare los datos con la partida de nacimiento, el DUI del representante y la documentación
            entregada. Puede corregir cualquier dato aquí mismo; los cambios se guardan al aprobar.
          </p>
          <p className="mt-1">
            Al aprobar, el estudiante se agrega a Administración &gt; Alumnos con su bachillerato y su
            diplomado o especialidad, y el representante de la sección 06 a Tutores, vinculado al
            estudiante (si ya existe, por ejemplo por un hermano, se reutiliza). El número de alumno será el
            número de expediente de la sección 09 o, si lo deja vacío, {application.school_year}-{folioLabel(application.folio)}.
          </p>
          <p className="mt-1">
            Para aprobar debe registrar el pago de la matrícula{fee ? ` (${money(fee)})` : ""}: el estudiante queda
            inscrito en la sección que elija, con su plan de pagos y la matrícula cobrada en Contabilidad.
          </p>
        </div>
      )}
      {application.reviewed_at && (
        <div className="rounded-xl border border-brand-100 bg-white p-4 text-sm text-slate-700">
          <p>
            <span className="font-semibold text-brand-900">
              {application.status === "rejected" ? "Rechazada" : "Recibido y revisado"}
            </span>
            {application.reviewed_by_name && ` por ${application.reviewed_by_name}`}
            {" · "}{dateTimeFormat.format(new Date(application.reviewed_at))}
          </p>
          {application.review_notes && <p className="mt-1 whitespace-pre-line">Observaciones: {application.review_notes}</p>}
        </div>
      )}
      {application.status === "approved" && application.records && (
        <AdmissionRecordsPanel records={application.records} />
      )}
      {application.status === "approved" && !(application.student_profile_id && application.guardian_profile_id) && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="flex-1">
            <span className="font-semibold">
              {application.student_profile_id ? "Falta registrar al representante como tutor." : "Esta matrícula todavía no tiene alumno ni tutor."}
            </span>{" "}
            Se aprobó antes de que aprobar los registrara.
          </p>
          <button type="button" className="admin-row-action" disabled={busy} onClick={() => addStudent.mutate()}>
            {addStudent.isPending ? "Agregando…" : application.student_profile_id ? "Agregar tutor" : "Agregar alumno y tutor"}
          </button>
        </div>
      )}
      {message && <p role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p>}

      <AdmissionFormFields value={form} errors={errors} catalog={catalog} disabled={!editable || busy}
        onChange={(next) => { setForm(next); setDirty(true); setMessage(null); setPreview(null); }} />
      <SchoolUseFields value={schoolUse} disabled={!editable || busy}
        onChange={(next) => { setSchoolUse(next); setDirty(true); setMessage(null); setPreview(null); }} />

      {pending && (
        <section id="approval-decision" className="scroll-mt-4 rounded-2xl border border-brand-100 bg-white p-4 sm:p-6">
          <h2 className="font-display text-lg font-semibold text-brand-900">Decisión</h2>
          {preview ? (
            <div className="mt-3">
              <ApprovalPreviewPanel
                preview={preview}
                busy={approve.isPending}
                confirmLabel={fee ? `Cobrar ${money(fee)} y aprobar` : undefined}
                onCancel={() => setPreview(null)}
                onConfirm={() => {
                  const found = validateEnrollment(enrollment, options.data);
                  setEnrollmentErrors(found);
                  if (Object.keys(found).length > 0) return focusFirstError();
                  approve.mutate();
                }}
              >
                <section aria-labelledby="enrollment-payment" className="space-y-3 rounded-xl border border-brand-100 p-4">
                  <div>
                    <h3 id="enrollment-payment" className="font-display text-base font-semibold text-brand-900">
                      Inscripción y pago de la matrícula
                    </h3>
                    <p className="text-sm text-slate-700">
                      Obligatorio para aprobar. Registre el pago que hizo la familia.
                    </p>
                  </div>
                  {options.isLoading && <LoadingState />}
                  {options.error && <ErrorState error={options.error} />}
                  {options.data && (
                    <EnrollmentPaymentFields value={enrollment} onChange={setEnrollment} options={options.data}
                      errors={enrollmentErrors} disabled={approve.isPending}
                      lockedSection={preview.student.current_section_id && preview.student.current_section
                        ? { id: preview.student.current_section_id, name: preview.student.current_section }
                        : null} />
                  )}
                </section>
              </ApprovalPreviewPanel>
            </div>
          ) : (
            <>
              <label className="mt-3 block text-sm font-medium text-slate-800">
                Observaciones
                <textarea rows={3} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)}
                  className="focus-ring mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                <span className="mt-1 block text-xs font-normal text-slate-600">Obligatorias para rechazar: explique el motivo.</span>
              </label>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button type="button" className="admin-row-action text-red-700" disabled={busy || !notes.trim()}
                  onClick={() => reject.mutate()}>
                  {reject.isPending ? "Rechazando…" : "Rechazar solicitud"}
                </button>
                <button type="button" disabled={busy}
                  onClick={() => { if (checkForm()) previewQuery.mutate(); }}
                  className="focus-ring min-h-11 rounded-lg bg-emerald-700 px-5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">
                  {previewQuery.isPending ? "Preparando vista previa…" : "Revisar y aprobar"}
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {(save.error || approve.error || reject.error || addStudent.error || previewQuery.error) && (
        <ErrorState error={save.error ?? approve.error ?? reject.error ?? addStudent.error ?? previewQuery.error} />
      )}

      {editable && dirty && (
        <div className="sticky bottom-0 -mx-1 flex justify-end gap-2 border-t border-brand-100 bg-brand-50/95 px-1 py-3 backdrop-blur">
          <button type="button" disabled={!dirty || busy}
            onClick={() => { if (checkForm()) save.mutate(); }}
            className="focus-ring min-h-11 rounded-lg bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
            {save.isPending ? "Guardando…" : "Guardar cambios"}
          </button>
        </div>
      )}
    </div>
  );
}
