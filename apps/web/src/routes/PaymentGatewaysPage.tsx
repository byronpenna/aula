import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ErrorState, LoadingState } from "../components/States";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";

const providers = { wompi: "Wompi", paypal: "PayPal" } as const;
type Provider = keyof typeof providers;
type Settings = { provider: Provider; configured: Record<Provider, boolean> };

export function PaymentGatewaysPage() {
  const { activeSchoolId } = useAuth();
  return <GatewaySettings key={activeSchoolId} schoolId={activeSchoolId} />;
}

function GatewaySettings({ schoolId }: { schoolId: string | null }) {
  const [selection, setSelection] = useState<Provider>();
  const client = useQueryClient();
  const key = ["admin", "payment-gateways", schoolId];
  const settings = useQuery({
    queryKey: key,
    queryFn: async () => (await apiClient.get<Settings>("/admin/payment-gateways")).data,
  });
  const save = useMutation({
    mutationFn: async (provider: Provider) =>
      (await apiClient.put<Settings>("/admin/payment-gateways", { provider })).data,
    onSuccess: async (updated) => {
      client.setQueryData(key, updated);
      setSelection(undefined);
      await client.invalidateQueries({ queryKey: ["payment-gateway"] });
    },
  });
  if (settings.isLoading) return <LoadingState />;
  if (settings.error) return <ErrorState error={settings.error} />;
  if (!settings.data) return null;
  const { provider: active, configured } = settings.data;
  const candidate = selection ?? active;
  return (
    <div className="max-w-3xl space-y-5">
      <Breadcrumbs items={[{ label: "Administración", to: "/admin" }, { label: "Pasarelas de pago" }]} />
      <header>
        <h1 className="font-display text-2xl font-bold">Pasarelas de pago</h1>
        <p className="mt-2 text-sm text-slate-700">El proveedor activo se usa para las nuevas compras de libros en línea.</p>
      </header>
      <form className="space-y-4 rounded-2xl border border-brand-100 bg-white p-5" onSubmit={(event) => {
        event.preventDefault();
        if (candidate !== active && configured[candidate] && !save.isPending) save.mutate(candidate);
      }}>
        <fieldset disabled={save.isPending} className="space-y-3">
          <legend className="mb-3 font-semibold">Proveedor del colegio</legend>
          {(["wompi", "paypal"] as const).map((provider) => (
            <label key={provider} className="flex min-h-14 items-center gap-3 rounded-xl border border-brand-100 p-3">
              <input type="radio" name="provider" className="focus-ring accent-brand-600" checked={candidate === provider}
                disabled={!configured[provider]} onChange={() => { save.reset(); setSelection(provider); }} />
              <span className="flex-1 font-medium">{providers[provider]}</span>
              <span className="text-sm text-slate-600">{configured[provider] ? "Configurado" : "Faltan credenciales"}</span>
              {active === provider && <span className="rounded-full bg-brand-50 px-2 py-1 text-xs font-medium">Activo</span>}
            </label>
          ))}
        </fieldset>
        <button type="submit" disabled={candidate === active || !configured[candidate] || save.isPending}
          className="focus-ring min-h-11 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
          {save.isPending ? "Guardando…" : "Guardar proveedor"}
        </button>
        {save.isSuccess && <p role="status" className="text-sm text-emerald-700">Proveedor actualizado.</p>}
        {save.isError && <ErrorState error={save.error} />}
      </form>
    </div>
  );
}
