import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiClient, ApiError } from "../lib/apiClient";
import { ChatIcon } from "./icons";

// Asistente de IA de la reportería: preguntas puntuales sobre el reporte que
// está en pantalla. El backend (POST /reports/assistant) arma el contexto con
// los mismos filtros y permisos de la reportería; aquí solo se envían los
// filtros, la pregunta y la conversación previa — nunca las cifras.

export interface AssistantFilters {
  from_date: string;
  through_date: string;
  group_by: "year" | "grade" | "course";
  year_id: string;
  grade_id: string;
  course_id: string;
}

type Turn = { role: "user" | "assistant"; content: string };

const MAX_QUESTION = 1000;
// Lo que acepta el backend (MAX_HISTORY_TURNS): las últimas 5 preguntas y respuestas.
const MAX_HISTORY = 10;

const SUGGESTIONS = [
  "¿Qué grupo necesita más atención y por qué?",
  "Resume la asistencia del período en tres puntos.",
  "¿Cuántos casos de seguimiento temprano hay y qué señales predominan?",
  "¿Cómo evolucionaron las entregas vencidas semana a semana?",
];

function errorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message;
  return "No se pudo obtener la respuesta. Intenta de nuevo.";
}

export function ReportAssistant({ schoolId, filters }: { schoolId: string; filters: AssistantFilters }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const logRef = useRef<HTMLDivElement>(null);

  const ask = useMutation({
    mutationFn: async (text: string) => {
      const optional = Object.fromEntries(
        (["year_id", "grade_id", "course_id"] as const)
          .filter((key) => filters[key] !== "")
          .map((key) => [key, filters[key]]),
      );
      return (await apiClient.post<{ answer: string }>(
        "/reports/assistant",
        {
          question: text,
          from_date: filters.from_date,
          through_date: filters.through_date,
          group_by: filters.group_by,
          ...optional,
          history: turns.slice(-MAX_HISTORY),
        },
        { params: { school_id: schoolId } },
      )).data;
    },
    onSuccess: (data, text) => {
      setTurns((previous) => [...previous, { role: "user", content: text }, { role: "assistant", content: data.answer }]);
      setQuestion("");
    },
  });

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [turns, ask.isPending]);

  function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || ask.isPending) return;
    ask.mutate(trimmed);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    send(question);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send(question);
    }
  }

  return (
    <section aria-labelledby="report-assistant" className="rounded-2xl border border-brand-100 bg-white shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4 sm:px-5">
        <div>
          <h2 id="report-assistant" className="flex items-center gap-2 font-display text-lg font-semibold text-brand-900">
            <ChatIcon className="size-5 text-brand-600" />
            Pregúntale a la IA
          </h2>
          <p className="mt-1 text-sm text-brand-700">
            Haz preguntas puntuales sobre este reporte. La IA solo usa los datos de los filtros aplicados.
          </p>
        </div>
        {turns.length > 0 && (
          <button type="button" onClick={() => { setTurns([]); ask.reset(); }}
            className="focus-ring min-h-10 rounded-full px-4 text-sm font-medium text-brand-700 hover:bg-brand-100">
            Nueva conversación
          </button>
        )}
      </div>

      <div ref={logRef} role="log" aria-live="polite" aria-label="Conversación con la IA"
        className="mx-4 mt-4 max-h-[28rem] space-y-3 overflow-y-auto sm:mx-5">
        {turns.length === 0 && !ask.isPending && (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((suggestion) => (
              <button key={suggestion} type="button" onClick={() => send(suggestion)}
                className="focus-ring min-h-10 rounded-full border border-brand-200 bg-brand-50/60 px-3 py-1.5 text-left text-sm text-brand-800 hover:border-brand-300 hover:bg-brand-50">
                {suggestion}
              </button>
            ))}
          </div>
        )}
        {turns.map((turn, index) => (
          <div key={index} className={turn.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-sm ${
              turn.role === "user"
                ? "bg-brand-800 text-white"
                : "border border-brand-100 bg-brand-50/60 text-brand-900"
            }`}>
              <span className="sr-only">{turn.role === "user" ? "Tú: " : "IA: "}</span>
              {turn.content}
            </div>
          </div>
        ))}
        {ask.isPending && (
          <div className="flex justify-start">
            <div role="status" className="inline-flex items-center gap-2 rounded-2xl border border-brand-100 bg-brand-50/60 px-4 py-2.5 text-sm text-brand-700">
              <span aria-hidden="true" className="size-3 rounded-full border-2 border-brand-200 border-t-brand-700 motion-safe:animate-spin" />
              Analizando el reporte…
            </div>
          </div>
        )}
      </div>

      {ask.isError && (
        <p role="alert" className="mx-4 mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 sm:mx-5">
          {errorMessage(ask.error)}
        </p>
      )}

      <form onSubmit={onSubmit} className="mt-4 rounded-b-2xl border-t border-brand-100 bg-brand-50/60 px-4 py-3 sm:px-5">
        <label htmlFor="report-assistant-question" className="sr-only">Tu pregunta sobre el reporte</label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <textarea id="report-assistant-question" rows={2} maxLength={MAX_QUESTION} value={question}
            onChange={(event) => setQuestion(event.target.value)} onKeyDown={onKeyDown}
            placeholder="Ej.: ¿Qué curso tiene más entregas vencidas?"
            className="focus-ring block min-h-10 w-full resize-y rounded-lg border border-brand-200 bg-white px-3 py-2 text-sm text-brand-900 shadow-xs hover:border-brand-300" />
          <button type="submit" disabled={ask.isPending || question.trim() === ""}
            className="focus-ring min-h-10 shrink-0 rounded-full bg-brand-800 px-5 text-sm font-semibold text-white shadow-sm hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-50">
            Preguntar
          </button>
        </div>
        <p className="mt-2 text-xs text-brand-700">
          Respuestas generadas por IA: verifica las cifras importantes en el reporte. Se envían datos
          agregados y carnés de alumnos, nunca nombres.
        </p>
      </form>
    </section>
  );
}
