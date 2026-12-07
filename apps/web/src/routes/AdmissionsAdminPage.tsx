import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { AdmissionCatalogPanel } from "../components/AdmissionCatalogPanel";
import { AdmissionImportPanel } from "../components/AdmissionImportPanel";
import { useEnrollmentOptions } from "../components/AdmissionEnrollment";
import { useAdmissionCatalog } from "../lib/useAdmissionCatalog";
import { CopyButton } from "../components/CopyButton";
import { EmptyState, ErrorState, LoadingState } from "../components/States";
import { useAuth } from "../context/AuthContext";
import {
  GRADE_LABELS,
  academicLabels,
  STATUS_CLASSES,
  STATUS_LABELS,
  admissionsApi,
  defaultSchoolYear,
  folioLabel,
  money,
  publicAdmissionUrl,
  type AdmissionLink,
  type ApplicationStatus,
} from "../lib/admissions";

const dateFormat = new Intl.DateTimeFormat("es-SV", { dateStyle: "medium" });

export function AdmissionsAdminPage() {
  const [params, setParams] = useSearchParams();
  const view = params.get("vista");
  const tab = view === "enlaces" ? "links" : view === "bachilleratos" ? "catalog"
    : view === "carga-masiva" ? "import" : "applications";

  return (
    <div className="space-y-5">
      <Breadcrumbs items={[{ label: "Administración", to: "/admin" }, { label: "Matrícula" }]} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Matrícula</h1>
          <p className="mt-1 text-sm text-slate-700">
            Registre matrículas en el colegio o envíe un enlace a las familias para que llenen la solicitud
            desde casa. Lo que envían las familias queda pendiente hasta que alguien lo revise y apruebe.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/admin/matricula/escanear"
            className="focus-ring inline-flex min-h-11 items-center rounded-lg border border-brand-300 bg-white px-4 text-sm font-semibold text-brand-800 hover:bg-brand-50">
            Escanear ficha
          </Link>
          <Link to="/admin/matricula/nueva"
            className="focus-ring inline-flex min-h-11 items-center rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">
            Nueva matrícula
          </Link>
        </div>
      </header>

      <div role="tablist" aria-label="Vistas de matrícula" className="flex gap-1 overflow-x-auto border-b border-brand-100">
        {([
          ["applications", "Solicitudes", {}],
          ["links", "Enlaces para familias", { vista: "enlaces" }],
          ["import", "Carga masiva (CSV)", { vista: "carga-masiva" }],
          ["catalog", "Bachilleratos", { vista: "bachilleratos" }],
        ] as const).map(([key, label, search]) => (
          <button key={key} role="tab" type="button" aria-selected={tab === key}
            onClick={() => setParams(search, { replace: true })}
            className={`focus-ring -mb-px min-h-11 border-b-2 px-4 text-sm font-semibold ${
              tab === key ? "border-brand-600 text-brand-900" : "border-transparent text-slate-600 hover:text-brand-800"
            }`}>
            {label}
          </button>
        ))}
      </div>

      {tab === "applications" && <ApplicationsList />}
      {tab === "links" && <LinksPanel />}
      {tab === "catalog" && <AdmissionCatalogPanel />}
      {tab === "import" && <AdmissionImportPanel />}
    </div>
  );
}

const FILTERS: [ApplicationStatus | "", string][] = [
  ["pending_review", "Pendientes"],
  ["approved", "Aprobadas"],
  ["rejected", "Rechazadas"],
  ["", "Todas"],
];

function ApplicationsList() {
  const { activeSchoolId } = useAuth();
  const [status, setStatus] = useState<ApplicationStatus | "">("pending_review");
  const [query, setQuery] = useState("");
  const catalog = useAdmissionCatalog();
  const list = useQuery({
    queryKey: ["admissions", activeSchoolId, status, query],
    queryFn: () => admissionsApi.list({ status: status || undefined, q: query || undefined }),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filtrar por estado">
          {FILTERS.map(([value, label]) => (
            <button key={label} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}
              className={`focus-ring min-h-11 rounded-lg px-3 text-sm font-medium ${
                status === value ? "bg-brand-600 text-white" : "border border-slate-300 bg-white text-slate-800 hover:bg-brand-50"
              }`}>
              {label}
            </button>
          ))}
        </div>
        <label className="ml-auto w-full sm:w-72">
          <span className="sr-only">Buscar por estudiante o representante</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar estudiante o representante"
            className="focus-ring min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" />
        </label>
      </div>

      {list.isLoading && <LoadingState />}
      {list.error && <ErrorState error={list.error} />}
      {list.data && list.data.length === 0 && (
        <EmptyState
          title={status === "pending_review" ? "No hay solicitudes pendientes" : "No hay solicitudes"}
          description="Las solicitudes que envían las familias desde el enlace aparecen aquí para revisión."
        />
      )}
      {list.data && list.data.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-brand-100 bg-white">
          <table className="min-w-full divide-y divide-slate-100 text-sm">
            <thead>
              <tr>
                <th scope="col">Ficha</th>
                <th scope="col">Estudiante</th>
                <th scope="col">Grado y opción</th>
                <th scope="col">Representante</th>
                <th scope="col">Origen</th>
                <th scope="col">Estado</th>
                <th scope="col"><span className="sr-only">Acciones</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.data.map((item) => (
                <tr key={item.id} className="hover:bg-brand-50/60">
                  <td className="px-3 py-2.5 tabular-nums text-slate-700">
                    {folioLabel(item.folio)}
                    <span className="block text-xs text-slate-500">{item.school_year}</span>
                  </td>
                  <td className="px-3 py-2.5 font-medium text-brand-900">
                    {item.student_last_names}, {item.student_first_names}
                  </td>
                  <td className="px-3 py-2.5 text-slate-700">
                    {GRADE_LABELS[item.grade]}
                    <AcademicCell catalog={catalog.data} track={item.track} program={item.program} />
                  </td>
                  <td className="px-3 py-2.5 text-slate-700">
                    {item.guardian_name}
                    <span className="block text-xs text-slate-600">{item.guardian_phone}</span>
                  </td>
                  <td className="px-3 py-2.5 text-slate-700">
                    {item.source === "public" ? "Enlace familiar" : "En el colegio"}
                    <span className="block text-xs text-slate-600">{dateFormat.format(new Date(item.created_at))}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_CLASSES[item.status]}`}>
                      {STATUS_LABELS[item.status]}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <Link to={`/admin/matricula/${item.id}`} className="admin-row-action">
                      {item.status === "pending_review" ? "Revisar" : "Ver"}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AcademicCell({ catalog, track, program }: {
  catalog: Parameters<typeof academicLabels>[0];
  track: string;
  program: string | null;
}) {
  const labels = academicLabels(catalog, track, program);
  return (
    <span className="block text-xs text-slate-600">
      {labels.track}
      {labels.program && <span className="block">{labels.program}</span>}
    </span>
  );
}

function LinksPanel() {
  const { activeSchoolId } = useAuth();
  const client = useQueryClient();
  const key = ["admission-links", activeSchoolId];
  const links = useQuery({ queryKey: key, queryFn: admissionsApi.links });
  const [label, setLabel] = useState("");
  const [schoolYear, setSchoolYear] = useState(String(defaultSchoolYear()));
  const [expiresOn, setExpiresOn] = useState("");
  // "": el plan por defecto del año (el que trae la matrícula).
  const [planId, setPlanId] = useState("");
  const options = useEnrollmentOptions(Number(schoolYear));
  const plans = options.data?.plans ?? [];
  const defaultPlan = plans.find((plan) => plan.id === options.data?.default_plan_id);
  const [justCreated, setJustCreated] = useState<AdmissionLink | null>(null);

  const create = useMutation({
    mutationFn: () =>
      admissionsApi.createLink(
        label.trim(),
        Number(schoolYear),
        // Vence al final del día indicado, hora local.
        expiresOn ? new Date(`${expiresOn}T23:59:59`).toISOString() : null,
        planId || null,
      ),
    onSuccess: async (link) => {
      setJustCreated(link);
      setLabel("");
      setExpiresOn("");
      setPlanId("");
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => admissionsApi.revokeLink(id),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });

  return (
    <div className="space-y-5">
      <form
        className="grid gap-3 rounded-2xl border border-brand-100 bg-white p-5 sm:grid-cols-[1fr_8rem_11rem_auto] sm:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          if (label.trim() && !create.isPending) create.mutate();
        }}
      >
        <h2 className="font-display text-base font-semibold text-brand-900 sm:col-span-4">Crear enlace de matrícula</h2>
        <label className="text-sm font-medium text-slate-800">
          Nombre del enlace
          <input value={label} onChange={(event) => setLabel(event.target.value)} required maxLength={120}
            placeholder="Ej.: Familias de nuevo ingreso 2027"
            className="focus-ring mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm" />
        </label>
        <label className="text-sm font-medium text-slate-800">
          Año lectivo
          <input type="number" value={schoolYear}
            onChange={(event) => { setSchoolYear(event.target.value); setPlanId(""); }}
            min={2000} max={2100} required
            className="focus-ring mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums" />
        </label>
        <label className="text-sm font-medium text-slate-800">
          Vence el (opcional)
          <input type="date" value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)}
            className="focus-ring mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm" />
        </label>
        <label className="text-sm font-medium text-slate-800 sm:col-span-3">
          Matrícula que verá la familia
          <select value={planId} onChange={(event) => setPlanId(event.target.value)}
            disabled={plans.length === 0}
            className="focus-ring mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm">
            <option value="">
              {defaultPlan
                ? `${defaultPlan.name}: ${money(defaultPlan.enrollment_fee)} (por defecto)`
                : `Sin plan de pagos para ${schoolYear}`}
            </option>
            {plans.filter((plan) => plan.id !== defaultPlan?.id).map((plan) => (
              <option key={plan.id} value={plan.id}>{plan.name}: {money(plan.enrollment_fee)}</option>
            ))}
          </select>
          <span className="mt-1 block text-xs font-normal text-slate-600">
            El formulario le avisa a la familia que debe cancelar este monto para que se apruebe la matrícula.
          </span>
        </label>
        <button type="submit" disabled={!label.trim() || create.isPending}
          className="focus-ring min-h-11 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
          {create.isPending ? "Creando…" : "Crear enlace"}
        </button>
        {create.isError && <div className="sm:col-span-4"><ErrorState error={create.error} /></div>}
      </form>

      {justCreated && (
        <div role="status" className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900">
          <p className="font-semibold">Enlace listo para enviar a las familias</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-white px-2 py-1 text-xs text-slate-800">{publicAdmissionUrl(justCreated.token)}</code>
            <CopyButton value={publicAdmissionUrl(justCreated.token)} label="Copiar enlace" />
            <WhatsAppShare link={justCreated} />
          </div>
        </div>
      )}

      {links.isLoading && <LoadingState />}
      {links.error && <ErrorState error={links.error} />}
      {links.data && links.data.length === 0 && (
        <EmptyState title="Aún no hay enlaces" description="Cree un enlace y compártalo con las familias por WhatsApp o correo." />
      )}
      {links.data && links.data.length > 0 && (
        <ul className="space-y-3">
          {links.data.map((link) => {
            const expired = link.expires_at !== null && new Date(link.expires_at) <= new Date();
            const usable = link.status === "active" && !expired;
            return (
              <li key={link.id} className="rounded-xl border border-brand-100 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-brand-900">{link.label}</p>
                    <p className="text-sm text-slate-600">
                      Año {link.school_year} · {link.submissions} solicitud(es) recibida(s)
                      {link.enrollment_fee && ` · Matrícula ${money(link.enrollment_fee)}`}
                      {link.expires_at && ` · ${expired ? "Venció" : "Vence"} el ${dateFormat.format(new Date(link.expires_at))}`}
                    </p>
                  </div>
                  <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${
                    usable ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-slate-100 text-slate-700 ring-slate-200"}`}>
                    {link.status === "revoked" ? "Desactivado" : expired ? "Vencido" : "Activo"}
                  </span>
                </div>
                {usable && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <code className="break-all rounded bg-slate-50 px-2 py-1 text-xs text-slate-800">{publicAdmissionUrl(link.token)}</code>
                    <CopyButton value={publicAdmissionUrl(link.token)} label="Copiar enlace" />
                    <WhatsAppShare link={link} />
                    <button type="button" className="admin-row-action ml-auto text-red-700"
                      disabled={revoke.isPending}
                      onClick={() => revoke.mutate(link.id)}>
                      Desactivar
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {revoke.isError && <ErrorState error={revoke.error} />}
    </div>
  );
}

function WhatsAppShare({ link }: { link: AdmissionLink }) {
  const text = `Solicitud de matrícula ${link.school_year} — Colegio Coronel Francisco Linares. Complete el formulario aquí: ${publicAdmissionUrl(link.token)}`;
  return (
    <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer"
      className="focus-ring rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-slate-100">
      Compartir por WhatsApp
    </a>
  );
}
