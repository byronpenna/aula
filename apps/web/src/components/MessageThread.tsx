import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ErrorState, LoadingState } from "./States";
import { apiClient } from "../lib/apiClient";
import { formatDateTime } from "../lib/dates";

interface MessagePage {
  messages: { id: string; sender_id: string; body: string; sender_name?: string; created_at: string }[];
  next_before: string | null;
}

export function MessageThread({
  title,
  url,
  userId,
  queryScope,
  canSend,
}: {
  title: string;
  url: string;
  userId: string;
  queryScope: string[];
  canSend: boolean;
}) {
  const [body, setBody] = useState("");
  const queryClient = useQueryClient();
  const thread = useInfiniteQuery({
    queryKey: [...queryScope, url],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) =>
      (await apiClient.get<MessagePage>(url, { params: { before: pageParam }, signal })).data,
    getNextPageParam: (lastPage) => lastPage.next_before,
    refetchInterval: 15000,
  });
  const send = useMutation({
    mutationFn: async (message: string) => apiClient.post(url, { body: message }),
    onSuccess: async () => {
      setBody("");
      await queryClient.invalidateQueries({ queryKey: queryScope });
    },
  });
  const messages = thread.data?.pages.slice().reverse().flatMap((page) => page.messages) ?? [];
  const latestMessageId = messages.at(-1)?.id;
  const historyRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const history = historyRef.current;
    if (history && latestMessageId) history.scrollTop = history.scrollHeight;
  }, [latestMessageId]);

  return (
    <section className="space-y-4 rounded-lg border border-brand-100 bg-white p-4">
      <h2 className="break-words font-display text-lg font-semibold text-brand-900">{title}</h2>
      {thread.isLoading && <LoadingState label="Cargando conversación…" />}
      {thread.isError && <ErrorState error={thread.error} />}
      {thread.hasNextPage && (
        <button
          type="button"
          onClick={() => void thread.fetchNextPage()}
          disabled={thread.isFetching}
          className="focus-ring rounded-md border border-brand-200 px-3 py-1 text-sm text-brand-700"
        >
          {thread.isFetchingNextPage ? "Cargando…" : "Ver mensajes anteriores"}
        </button>
      )}
      {thread.isSuccess && messages.length === 0 && (
        <p className="text-sm text-slate-500">Todavía no hay mensajes en esta conversación.</p>
      )}
      <ol
        ref={historyRef}
        className="max-h-[28rem] space-y-3 overflow-y-auto"
        aria-label="Historial de mensajes"
        aria-live="polite"
      >
        {messages.map((message) => {
          const mine = message.sender_id === userId;
          return (
            <li
              key={message.id}
              className={"max-w-[90%] rounded-lg px-3 py-2 text-sm " +
                (mine ? "ml-auto bg-brand-50" : "mr-auto bg-slate-100")}
            >
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium text-brand-900">{mine ? "Tú" : (message.sender_name ?? title)}</span>
                <time className="text-xs text-slate-500" dateTime={message.created_at}>
                  {formatDateTime(message.created_at)}
                </time>
              </div>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.body}</p>
            </li>
          );
        })}
      </ol>
      {canSend && (
        <form
          className="space-y-2 border-t border-brand-100 pt-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (body.trim() && !send.isPending) send.mutate(body.trim());
          }}
        >
          <label htmlFor="message-body" className="block text-sm font-medium">Escribe un mensaje</label>
          <textarea
            id="message-body"
            value={body}
            onChange={(event) => setBody(event.target.value)}
            readOnly={send.isPending}
            maxLength={4000}
            rows={3}
            className="focus-ring w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <button
            type="submit"
            disabled={!body.trim() || send.isPending}
            className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {send.isPending ? "Enviando…" : "Enviar"}
          </button>
          {send.isError && <ErrorState error={send.error} />}
        </form>
      )}
    </section>
  );
}
