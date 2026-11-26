import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { EmptyState, ErrorState, LoadingState } from "../components/States";
import { apiClient } from "../lib/apiClient";
import { formatDateOnly, formatDateTime } from "../lib/dates";
import { useNotifications, type NotificationItem } from "../lib/notifications";

const categories: Record<NotificationItem["kind"], string> = {
  assignment: "Tareas",
  grade: "Notas",
  message: "Mensajes",
  payment: "Pagos",
  conduct: "Conducta",
};

export function NotificationsPage() {
  const { query, queryKey, params } = useNotifications();
  const queryClient = useQueryClient();
  const [onlyUnread, setOnlyUnread] = useState(false);
  const mark = useMutation({
    mutationFn: async (keys: string[]) => apiClient.post("/notifications/read", { keys }, { params }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });
  const items = query.data?.items ?? [];
  const unread = items.filter((item) => !item.read);
  const visible = onlyUnread ? unread : items;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-brand-900">Notificaciones</h1>
        {unread.length > 0 && (
          <button
            type="button"
            onClick={() => mark.mutate(unread.map((item) => item.key))}
            disabled={mark.isPending}
            className="focus-ring rounded-md border border-brand-200 bg-white px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-60"
          >
            Marcar todas como leídas
          </button>
        )}
      </div>
      {items.length > 0 && (
        <div className="flex items-center gap-2">
          {[false, true].map((unreadOnly) => (
            <button
              key={String(unreadOnly)}
              type="button"
              aria-pressed={onlyUnread === unreadOnly}
              onClick={() => setOnlyUnread(unreadOnly)}
              className={`focus-ring rounded-full px-3 py-1 text-sm font-medium ${
                onlyUnread === unreadOnly ? "bg-brand-600 text-white" : "bg-brand-50 text-brand-700"
              }`}
            >
              {unreadOnly ? `Sin leer (${unread.length})` : "Todas"}
            </button>
          ))}
        </div>
      )}
      {query.isLoading && <LoadingState label="Cargando notificaciones…" />}
      {query.isError && <ErrorState error={query.error} />}
      {mark.isError && <ErrorState error={mark.error} />}
      {query.isSuccess && visible.length === 0 && (
        <EmptyState title={onlyUnread ? "Estás al día" : "Todavía no hay notificaciones"} />
      )}
      {visible.length > 0 && (
        <ul className="divide-y divide-brand-100 overflow-hidden rounded-xl border border-brand-100 bg-white">
          {visible.map((item) => (
            <li className={`flex flex-wrap items-center justify-between gap-3 p-4 ${item.read ? "" : "bg-brand-50/60"}`} key={item.key}>
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-medium text-brand-700">
                  {categories[item.kind]}{item.read ? "" : " · Sin leer"}
                </p>
                <Link
                  to={item.href}
                  onClick={() => { if (!item.read && !mark.isPending) mark.mutate([item.key]); }}
                  className="focus-ring rounded font-medium text-brand-900 hover:underline"
                >
                  {item.title}
                </Link>
                <p className="break-words text-sm text-slate-700">{item.detail}</p>
                <time className="block text-xs text-slate-600" dateTime={item.due_at ?? item.occurred_at}>
                  {item.kind === "payment"
                    ? formatDateOnly(item.occurred_at.slice(0, 10))
                    : (item.due_at ? "Vence el " : "") + formatDateTime(item.due_at ?? item.occurred_at)}
                </time>
              </div>
              {!item.read && (
                <button
                  type="button"
                  disabled={mark.isPending}
                  onClick={() => mark.mutate([item.key])}
                  className="focus-ring rounded-md px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100 disabled:opacity-60"
                >
                  Marcar como leída
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
