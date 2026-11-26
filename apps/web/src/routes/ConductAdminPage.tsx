import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ConductReportList } from "../components/ConductReportList";
import { EmptyState, ErrorState, ForbiddenState, LoadingState } from "../components/States";
import { apiClient } from "../lib/apiClient";
import {
  SEVERITIES,
  SEVERITY_LABELS,
  SEVERITY_PLURAL,
  STATUS_LABELS,
  type ConductCode,
  type ConductMeasure,
  type ConductReportPage,
  type ConductSeverity,
  type ConductStatus,
} from "../lib/conduct";
import { useSchoolPermissions } from "../lib/useSchoolPermissions";

type TabKey = "casos" | "faltas" | "medidas";
const TABS: { key: TabKey; label: string }[] = [
  { key: "casos", label: "Casos" },
  { key: "faltas", label: "Catálogo de faltas" },
  { key: "medidas", label: "Medidas" },
];

const fieldClass =
  "focus-ring mt-1 block min-h-11 w-full rounded-md border border-slate-300 bg-white px-2 text-sm";
const primaryButton =
  "focus-ring inline-flex min-h-11 items-center rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60";

// Administración > Conducta (permiso conduct:manage): bandeja de casos del
// colegio, catálogo de faltas (leves, medias y graves) y catálogo de medidas.
export function ConductAdminPage() {
  const { data: permissions, isLoading } = useSchoolPermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = (searchParams.get("tab") as TabKey | null) ?? "casos";

  if (isLoading) return <LoadingState />;
  if (!permissions?.permissions.includes("conduct:manage")) {
    return <ForbiddenState message="Solo coordinación y administración pueden gestionar la conducta." />;
  }

  return (
    <div className="space-y-4">
      <Breadcrumbs items={[{ label: "Administración", to: "/admin" }, { label: "Conducta" }]} />
      <div>
        <h1 className="font-display text-2xl font-bold text-brand-900">Conducta</h1>
        <p className="text-sm text-brand-700">
          Da seguimiento a los casos y ajusta las faltas y medidas que usa el colegio.
        </p>
      </div>
      <div className="flex flex-wrap gap-1 border-b border-brand-100" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setSearchParams({ tab: t.key })}
            className={`focus-ring rounded-t-md px-3 py-2 text-sm font-medium ${
              tab === t.key ? "border-b-2 border-brand-600 text-brand-900" : "text-brand-700 hover:text-brand-900"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === "casos" && <CasesTab />}
      {tab === "faltas" && <CodesTab />}
      {tab === "medidas" && <MeasuresTab />}
    </div>
  );
}

function CasesTab() {
  const [searchParams, setSearchParams] = useSearchParams();
  const severity = (searchParams.get("gravedad") ?? "") as ConductSeverity | "";
  const status = (searchParams.get("estado") ?? "open") as ConductStatus | "";
  const page = Number(searchParams.get("pagina") ?? "1") || 1;

  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(searchParams);
    next.set(key, value);
    next.delete("pagina");
    setSearchParams(next);
  }

  const params = { severity: severity || undefined, status: status || undefined, page };
  const queryKey = ["conduct", "reports", params];
  const reports = useQuery<ConductReportPage>({
    queryKey,
    queryFn: async () => (await apiClient.get("/conduct/reports", { params })).data,
  });
  const pages = reports.data ? Math.max(1, Math.ceil(reports.data.total / reports.data.page_size)) : 1;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        <label className="text-sm font-medium text-brand-900">
          Gravedad
          <select value={severity} onChange={(e) => setFilter("gravedad", e.target.value)} className={fieldClass}>
            <option value="">Todas</option>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {SEVERITY_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-brand-900">
          Estado
          <select value={status} onChange={(e) => setFilter("estado", e.target.value)} className={fieldClass}>
            <option value="">Todos</option>
            {(Object.keys(STATUS_LABELS) as ConductStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {reports.isLoading && <LoadingState label="Cargando casos…" />}
      {reports.isError && <ErrorState error={reports.error} />}
      {reports.data && reports.data.items.length === 0 && (
        <EmptyState title="No hay casos con estos filtros" />
      )}
      {reports.data && reports.data.items.length > 0 && (
        <>
          <p className="text-sm text-slate-600">{reports.data.total} casos</p>
          <ConductReportList
            reports={reports.data.items}
            canManage
            showStudent
            invalidate={[["conduct", "reports"]]}
          />
          {pages > 1 && (
            <nav aria-label="Páginas de casos" className="flex items-center gap-2">
              <button
                type="button"
                className="admin-row-action focus-ring"
                disabled={page <= 1}
                onClick={() => setFilter("pagina", String(page - 1))}
              >
                Anterior
              </button>
              <span className="text-sm text-slate-700">
                Página {page} de {pages}
              </span>
              <button
                type="button"
                className="admin-row-action focus-ring"
                disabled={page >= pages}
                onClick={() => setFilter("pagina", String(page + 1))}
              >
                Siguiente
              </button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

function CodesTab() {
  const codes = useQuery<ConductCode[]>({
    queryKey: ["conduct", "codes"],
    queryFn: async () => (await apiClient.get("/conduct/codes")).data,
  });
  const [creating, setCreating] = useState(false);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-700">
          Las faltas marcadas «Automática» las genera el sistema al acumular tres faltas de la gravedad
          anterior: solo puedes cambiar su nombre y descripción.
        </p>
        {!creating && (
          <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
            Nueva falta
          </button>
        )}
      </div>
      {creating && <CodeForm onDone={() => setCreating(false)} />}
      {codes.isLoading && <LoadingState label="Cargando catálogo…" />}
      {codes.isError && <ErrorState error={codes.error} />}
      {codes.data &&
        SEVERITIES.map((severity) => {
          const rows = codes.data.filter((code) => code.severity === severity);
          return (
            <section key={severity} aria-labelledby={`codes-${severity}`} className="space-y-2">
              <h2 id={`codes-${severity}`} className="text-base font-semibold text-brand-900">
                {SEVERITY_PLURAL[severity]} ({rows.length})
              </h2>
              <div className="overflow-x-auto rounded-xl border border-brand-100 bg-white">
                <table className="w-full min-w-[640px] border-collapse text-sm">
                  <thead>
                    <tr>
                      <th scope="col">Código</th>
                      <th scope="col">Falta</th>
                      <th scope="col">Estado</th>
                      <th scope="col">
                        <span className="sr-only">Acciones</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((code) => (
                      <CodeRow key={code.id} code={code} />
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
    </div>
  );
}

function CodeRow({ code }: { code: ConductCode }) {
  const [editing, setEditing] = useState(false);
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: async () =>
      (
        await apiClient.patch(`/conduct/codes/${code.id}`, {
          status: code.status === "active" ? "archived" : "active",
        })
      ).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["conduct", "codes"] }),
  });

  if (editing) {
    return (
      <tr>
        <td colSpan={4}>
          <CodeForm code={code} onDone={() => setEditing(false)} />
        </td>
      </tr>
    );
  }
  return (
    <tr className="border-t border-slate-100 align-top">
      <td className="font-mono font-semibold text-brand-900">{code.code}</td>
      <td>
        <p className="font-medium text-brand-900">{code.title}</p>
        {code.description && <p className="text-slate-600">{code.description}</p>}
        {toggle.isError && <ErrorState error={toggle.error} />}
      </td>
      <td>
        {code.system_key ? (
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Automática</span>
        ) : code.status === "active" ? (
          <span className="text-xs font-semibold text-emerald-700">Activa</span>
        ) : (
          <span className="text-xs font-semibold text-slate-500">Archivada</span>
        )}
      </td>
      <td>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="admin-row-action focus-ring"
            onClick={() => setEditing(true)}
            aria-label={`Editar ${code.code}`}
          >
            Editar
          </button>
          {!code.system_key && (
            <button
              type="button"
              className="admin-row-action focus-ring"
              disabled={toggle.isPending}
              onClick={() => toggle.mutate()}
              aria-label={`${code.status === "active" ? "Archivar" : "Reactivar"} ${code.code}`}
            >
              {code.status === "active" ? "Archivar" : "Reactivar"}
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

function CodeForm({ code, onDone }: { code?: ConductCode; onDone: () => void }) {
  const queryClient = useQueryClient();
  const system = Boolean(code?.system_key);
  const [value, setValue] = useState(code?.code ?? "");
  const [severity, setSeverity] = useState<ConductSeverity>(code?.severity ?? "minor");
  const [title, setTitle] = useState(code?.title ?? "");
  const [description, setDescription] = useState(code?.description ?? "");
  const mutation = useMutation({
    mutationFn: async () => {
      const body = system
        ? { title, description: description || null }
        : { code: value, severity, title, description: description || null };
      return code
        ? (await apiClient.patch(`/conduct/codes/${code.id}`, body)).data
        : (await apiClient.post("/conduct/codes", body)).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conduct", "codes"] });
      onDone();
    },
  });

  return (
    <form
      className="space-y-3 rounded-xl border border-brand-100 bg-brand-50/40 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        mutation.mutate();
      }}
    >
      <h3 className="text-base font-semibold text-brand-900">{code ? `Editar ${code.code}` : "Nueva falta"}</h3>
      <div className="grid gap-3 md:grid-cols-[8rem_10rem_1fr]">
        <label className="block text-sm font-medium text-brand-900">
          Código
          <input
            required
            maxLength={12}
            disabled={system}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={`${fieldClass} uppercase`}
          />
        </label>
        <label className="block text-sm font-medium text-brand-900">
          Gravedad
          <select
            disabled={system}
            value={severity}
            onChange={(e) => setSeverity(e.target.value as ConductSeverity)}
            className={fieldClass}
          >
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {SEVERITY_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium text-brand-900">
          Nombre
          <input
            required
            minLength={3}
            maxLength={140}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={fieldClass}
          />
        </label>
        <label className="block text-sm font-medium text-brand-900 md:col-span-3">
          Descripción
          <textarea
            rows={2}
            maxLength={500}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="focus-ring mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm"
          />
        </label>
      </div>
      {mutation.isError && <ErrorState error={mutation.error} />}
      <div className="flex gap-2">
        <button type="submit" disabled={mutation.isPending} className={primaryButton}>
          {mutation.isPending ? "Guardando…" : "Guardar"}
        </button>
        <button type="button" className="admin-row-action focus-ring" onClick={onDone}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function MeasuresTab() {
  const measures = useQuery<ConductMeasure[]>({
    queryKey: ["conduct", "measures"],
    queryFn: async () => (await apiClient.get("/conduct/measures")).data,
  });
  const [creating, setCreating] = useState(false);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-700">Medidas que se eligen al resolver un caso de conducta.</p>
        {!creating && (
          <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
            Nueva medida
          </button>
        )}
      </div>
      {creating && <MeasureForm onDone={() => setCreating(false)} />}
      {measures.isLoading && <LoadingState label="Cargando medidas…" />}
      {measures.isError && <ErrorState error={measures.error} />}
      {measures.data && (
        <div className="overflow-x-auto rounded-xl border border-brand-100 bg-white">
          <table className="w-full min-w-[560px] border-collapse text-sm">
            <thead>
              <tr>
                <th scope="col">Medida</th>
                <th scope="col">Estado</th>
                <th scope="col">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {measures.data.map((measure) => (
                <MeasureRow key={measure.id} measure={measure} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function MeasureRow({ measure }: { measure: ConductMeasure }) {
  const [editing, setEditing] = useState(false);
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: async () =>
      (
        await apiClient.patch(`/conduct/measures/${measure.id}`, {
          status: measure.status === "active" ? "archived" : "active",
        })
      ).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["conduct", "measures"] }),
  });

  if (editing) {
    return (
      <tr>
        <td colSpan={3}>
          <MeasureForm measure={measure} onDone={() => setEditing(false)} />
        </td>
      </tr>
    );
  }
  return (
    <tr className="border-t border-slate-100 align-top">
      <td>
        <p className="font-medium text-brand-900">{measure.name}</p>
        {measure.description && <p className="text-slate-600">{measure.description}</p>}
        {toggle.isError && <ErrorState error={toggle.error} />}
      </td>
      <td>
        <span
          className={`text-xs font-semibold ${measure.status === "active" ? "text-emerald-700" : "text-slate-500"}`}
        >
          {measure.status === "active" ? "Activa" : "Archivada"}
        </span>
      </td>
      <td>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="admin-row-action focus-ring"
            onClick={() => setEditing(true)}
            aria-label={`Editar ${measure.name}`}
          >
            Editar
          </button>
          <button
            type="button"
            className="admin-row-action focus-ring"
            disabled={toggle.isPending}
            onClick={() => toggle.mutate()}
            aria-label={`${measure.status === "active" ? "Archivar" : "Reactivar"} ${measure.name}`}
          >
            {measure.status === "active" ? "Archivar" : "Reactivar"}
          </button>
        </div>
      </td>
    </tr>
  );
}

function MeasureForm({ measure, onDone }: { measure?: ConductMeasure; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(measure?.name ?? "");
  const [description, setDescription] = useState(measure?.description ?? "");
  const mutation = useMutation({
    mutationFn: async () => {
      const body = { name, description: description || null };
      return measure
        ? (await apiClient.patch(`/conduct/measures/${measure.id}`, body)).data
        : (await apiClient.post("/conduct/measures", body)).data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conduct", "measures"] });
      onDone();
    },
  });

  return (
    <form
      className="space-y-3 rounded-xl border border-brand-100 bg-brand-50/40 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        mutation.mutate();
      }}
    >
      <h3 className="text-base font-semibold text-brand-900">{measure ? `Editar ${measure.name}` : "Nueva medida"}</h3>
      <label className="block text-sm font-medium text-brand-900">
        Nombre
        <input
          required
          minLength={3}
          maxLength={140}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={fieldClass}
        />
      </label>
      <label className="block text-sm font-medium text-brand-900">
        Descripción
        <textarea
          rows={2}
          maxLength={500}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="focus-ring mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm"
        />
      </label>
      {mutation.isError && <ErrorState error={mutation.error} />}
      <div className="flex gap-2">
        <button type="submit" disabled={mutation.isPending} className={primaryButton}>
          {mutation.isPending ? "Guardando…" : "Guardar"}
        </button>
        <button type="button" className="admin-row-action focus-ring" onClick={onDone}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

