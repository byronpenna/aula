import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { EmptyState, ErrorState, LoadingState } from "../components/States";
import { MessageThread } from "../components/MessageThread";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import { formatDateTime } from "../lib/dates";

interface Contact {
  id: string;
  display_name: string;
  handle: string | null;
  last_message_at: string | null;
}

const refreshInterval = 15000;

export function MessagesPage() {
  const { activeSchoolId, me } = useAuth();
  const school = me?.memberships.find((membership) => membership.school_id === activeSchoolId);
  if (!me || !school?.roles.includes("student")) {
    return <EmptyState title="Mensajes privados" description="Disponible para estudiantes." />;
  }
  return <Inbox key={school.school_id + me.id} schoolId={school.school_id} userId={me.id} />;
}

function Inbox({ schoolId, userId }: { schoolId: string; userId: string }) {
  const [search, setSearch] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const selected = searchParams.get("contacto");
  const inboxKey = ["direct-messages", schoolId, userId];
  const contacts = useQuery({
    queryKey: [...inboxKey, "contacts"],
    queryFn: async ({ signal }) =>
      (await apiClient.get<Contact[]>("/messages/contacts", { signal })).data,
    refetchInterval: refreshInterval,
  });
  const peer = contacts.data?.find((contact) => contact.id === selected);
  const term = search.trim().toLocaleLowerCase();
  const matches = contacts.data?.filter((contact) =>
    [contact.display_name, "@" + (contact.handle ?? "")].some((value) =>
      value.toLocaleLowerCase().includes(term),
    ),
  );

  return (
    <div className="space-y-4">
      <h1 className="font-display text-2xl font-semibold text-brand-900">Mensajes privados</h1>
      <div className="grid items-start gap-4 md:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="space-y-3 rounded-lg border border-brand-100 bg-white p-4">
          <label className="block text-sm font-medium" htmlFor="contact-search">Buscar estudiantes</label>
          <input
            id="contact-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="focus-ring w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          {contacts.isLoading && <LoadingState label="Cargando estudiantes…" />}
          {contacts.isError && <ErrorState error={contacts.error} />}
          {matches?.length === 0 && <p className="text-sm text-slate-500">No hay coincidencias.</p>}
          <ul className="max-h-64 space-y-1 overflow-auto md:max-h-[32rem]">
            {matches?.map((contact) => (
              <li key={contact.id}>
                <button
                  type="button"
                  aria-pressed={selected === contact.id}
                  onClick={() => setSearchParams({ contacto: contact.id })}
                  className={"focus-ring w-full rounded-md px-3 py-2 text-left text-sm text-brand-900 " +
                    (selected === contact.id ? "bg-brand-100" : "hover:bg-brand-50")}
                >
                  <span className="block break-words font-medium">{contact.display_name}</span>
                  {contact.handle && <span className="block text-xs text-slate-600">@{contact.handle}</span>}
                  {contact.last_message_at && (
                    <span className="block text-xs text-slate-500">{formatDateTime(contact.last_message_at)}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </aside>
        {peer ? (
          <MessageThread
            key={peer.id}
            title={peer.display_name}
            url={"/messages/threads/" + peer.id}
            userId={userId}
            queryScope={inboxKey}
            canSend
          />
        ) : (
          <EmptyState title="Elige un estudiante" description="Selecciona un nombre para abrir una conversación." />
        )}
      </div>
    </div>
  );
}
