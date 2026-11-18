import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import type { GoogleCalendarStatus, Me, MeUpdate } from "../lib/types";
import { ErrorState, LoadingState } from "../components/States";

// Autoservicio (sección "cualquier usuario, sin importar su rol"): elegir un
// @handle propio para poder ser mencionado/tageado — vive fuera de Administración
// > Usuarios porque no requiere USERS_MANAGE (ver `PATCH /me` en identity/router.py).
export function MyProfilePage() {
  const { me, refreshMe } = useAuth();
  const [handleInput, setHandleInput] = useState(me?.handle ?? "");

  const mutation = useMutation({
    mutationFn: async (handle: string) =>
      (await apiClient.patch<Me>("/me", { handle: handle.trim() || null } satisfies MeUpdate)).data,
    onSuccess: async () => {
      await refreshMe();
    },
  });

  if (!me) return null;

  return (
    <div className="max-w-md space-y-4">
      <h1 className="font-display text-2xl font-bold text-brand-900">Mi perfil</h1>
      <div className="rounded-xl border border-brand-100 bg-white p-5">
        <p className="text-sm text-slate-700">{me.display_name}</p>
        {me.email && <p className="text-xs text-slate-500">{me.email}</p>}

        <label className="mt-4 block text-sm font-medium text-slate-700" htmlFor="handle">
          Mi usuario (para que te puedan mencionar)
        </label>
        <div className="mt-1 flex items-center gap-2">
          <span className="text-slate-400">@</span>
          <input
            id="handle"
            className="focus-ring w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm"
            placeholder="nombre.apellido"
            value={handleInput}
            onChange={(e) => setHandleInput(e.target.value)}
          />
        </div>
        <p className="mt-1 text-xs text-slate-500">
          3-20 caracteres, empieza con una letra: solo letras, números o guion bajo.
        </p>

        {mutation.isError && <ErrorState error={mutation.error} />}
        {mutation.isSuccess && (
          <p className="mt-2 text-sm text-green-700">Usuario actualizado.</p>
        )}

        <button
          type="button"
          disabled={mutation.isPending}
          onClick={() => mutation.mutate(handleInput)}
          className="focus-ring mt-3 rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {mutation.isPending ? "Guardando…" : "Guardar"}
        </button>
      </div>

      <GoogleCalendarSection />
    </div>
  );
}

// Conectar/desconectar la cuenta de Google (sección nueva: sincronizar el
// calendario de un curso). Conectar es por usuario, una sola vez, reutilizable
// después en cualquiera de sus cursos (ver CourseDetailPage.tsx); desconectar
// aquí desincroniza TODOS los cursos de un golpe (calendar_sync/service.py::
// disconnect_google_account), por eso pide confirmación explícita.
function GoogleCalendarSection() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const googleError = searchParams.get("google_error") === "1";

  const queryKey = ["me", "google-calendar"];
  const { data, isLoading, error } = useQuery<GoogleCalendarStatus>({
    queryKey,
    queryFn: async () => (await apiClient.get("/me/google-calendar")).data,
  });

  const connectMutation = useMutation({
    mutationFn: async () =>
      (await apiClient.post("/me/google-calendar/connect", { return_to: "/perfil" })).data
        .authorize_url as string,
    onSuccess: (authorizeUrl) => {
      window.location.href = authorizeUrl;
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: async () => apiClient.delete("/me/google-calendar"),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  return (
    <div className="rounded-xl border border-brand-100 bg-white p-5">
      <h2 className="font-display text-lg font-semibold text-brand-900">Google Calendar</h2>
      <p className="mt-1 text-sm text-slate-500">
        Conecta tu cuenta de Google para poder sincronizar el calendario de tus cursos.
      </p>

      {googleError && (
        <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          No se pudo completar la conexión con Google. Intenta de nuevo.
        </p>
      )}

      {isLoading && <LoadingState label="Cargando…" />}
      {error && <ErrorState error={error} />}

      {data && !data.connected && (
        <button
          type="button"
          disabled={connectMutation.isPending}
          onClick={() => {
            setSearchParams({});
            connectMutation.mutate();
          }}
          className="focus-ring mt-3 rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
        >
          Conectar con Google
        </button>
      )}

      {data && data.connected && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className="text-sm text-slate-700">
            Conectado como <span className="font-medium">{data.google_email}</span>
          </p>
          <button
            type="button"
            disabled={disconnectMutation.isPending}
            onClick={() => {
              if (
                confirm(
                  "¿Desconectar tu cuenta de Google? Esto desincroniza todos los cursos que tengas sincronizados.",
                )
              ) {
                disconnectMutation.mutate();
              }
            }}
            className="focus-ring rounded-md border border-red-200 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50 disabled:opacity-60"
          >
            Desconectar
          </button>
        </div>
      )}

      {connectMutation.isError && <ErrorState error={connectMutation.error} />}
      {disconnectMutation.isError && <ErrorState error={disconnectMutation.error} />}
    </div>
  );
}
