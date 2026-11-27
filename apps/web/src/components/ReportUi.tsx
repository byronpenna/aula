import type { ReactNode } from "react";
import type { ReportOption } from "../lib/reportFilters";

// Piezas visuales compartidas por las pantallas de Reportería (solo presentación).

export const reportInputClass =
  "focus-ring mt-1.5 block min-h-10 w-full rounded-lg border border-brand-200 bg-white px-3 py-2 text-sm text-brand-900 shadow-xs hover:border-brand-300";
export const reportLabelClass = "block text-sm font-medium text-brand-900";

export function FilterSelect({ label, value, options, onChange, allLabel = "Todos" }: {
  label: string; value: string; options: ReportOption[]; onChange: (value: string) => void; allLabel?: string;
}) {
  return (
    <label className={reportLabelClass}>
      {label}
      <select className={reportInputClass} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{allLabel}</option>
        {options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </label>
  );
}

export function FilterPanel({ title, children, footnote, validation, dirty, onReset, onSubmit }: {
  title: string;
  children: ReactNode;
  footnote: string;
  validation: string;
  dirty: boolean;
  onReset: () => void;
  onSubmit: () => void;
}) {
  return (
    <form
      aria-label={title}
      className="rounded-2xl border border-brand-100 bg-white shadow-sm"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="space-y-4 p-4 sm:p-5">
        <h2 className="font-display text-base font-semibold text-brand-900">{title}</h2>
        {children}
      </div>
      <div className="flex flex-col gap-3 rounded-b-2xl border-t border-brand-100 bg-brand-50/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <p className="text-xs text-brand-700">{footnote}</p>
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          {dirty && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800" role="status">
              <span aria-hidden="true" className="size-2 rounded-full bg-amber-500" />
              Cambios sin aplicar
            </span>
          )}
          <button type="button" onClick={onReset}
            className="focus-ring min-h-10 rounded-full px-4 text-sm font-medium text-brand-700 hover:bg-brand-100">
            Restablecer
          </button>
          <button type="submit"
            className="focus-ring min-h-10 rounded-full bg-brand-800 px-5 text-sm font-semibold text-white shadow-sm hover:bg-brand-900">
            Aplicar filtros
          </button>
        </div>
      </div>
      {validation && (
        <p role="alert" className="border-t border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800 sm:px-5">{validation}</p>
      )}
    </form>
  );
}

// Barra de proporción con leyenda numérica: el color nunca es la única pista,
// cada segmento tiene su etiqueta, cantidad y porcentaje en texto.
export interface Segment { label: string; value: number; color: string }

export function ProportionBar({ title, segments, emptyLabel }: { title: string; segments: Segment[]; emptyLabel: string }) {
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const pct = new Intl.NumberFormat("es-SV", { style: "percent", maximumFractionDigits: 0 });
  return (
    <div className="rounded-xl border border-brand-100 bg-white p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-brand-900">{title}</h3>
        <span className="text-xs text-brand-700 tabular-nums">{total} registros</span>
      </div>
      {total === 0 ? (
        <p className="mt-3 text-sm text-brand-700">{emptyLabel}</p>
      ) : (
        <>
          <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-brand-50" aria-hidden="true">
            {segments.map((segment) => segment.value > 0 && (
              <div key={segment.label} className={segment.color} style={{ width: `${(100 * segment.value) / total}%` }} />
            ))}
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            {segments.map((segment) => (
              <div key={segment.label} className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-2 text-brand-800">
                  <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${segment.color}`} />
                  {segment.label}
                </dt>
                <dd className="tabular-nums">
                  <span className="font-semibold text-brand-900">{segment.value}</span>
                  <span className="ml-1 text-xs text-brand-600">{pct.format(segment.value / total)}</span>
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}

export function RefreshingHint({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <span role="status" className="inline-flex items-center gap-1.5 text-xs text-brand-700">
      <span aria-hidden="true" className="size-3 rounded-full border-2 border-brand-200 border-t-brand-700 motion-safe:animate-spin" />
      Actualizando…
    </span>
  );
}
