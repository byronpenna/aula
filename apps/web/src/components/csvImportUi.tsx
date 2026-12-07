import { useId, useState, type ReactNode } from "react";
import { formatDateOnly } from "../lib/dates";
import { normalizeDate, type ParsedFile } from "../lib/csvImport";
import { ChevronLeftIcon, ChevronRightIcon, UploadIcon } from "./icons";

// Piezas comunes de las cargas desde CSV con vista previa (Académico > Matrícula
// masiva y Matrícula > Carga masiva): pasos numerados, zona para soltar el
// archivo y la tabla editable con las filas leídas.

const MAX_ROWS = 300;
const PAGE_SIZE = 25;

export const inputClass =
  "focus-ring block min-h-10 w-full rounded-lg border border-brand-200 bg-white px-3 py-2 text-sm text-brand-900 shadow-xs hover:border-brand-300 disabled:bg-brand-50";
export const primaryBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-brand-800 px-4 text-sm font-semibold text-white shadow-sm hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-brand-200 bg-white px-4 text-sm font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50";
export const linkBtn =
  "focus-ring rounded-full px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50";

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-sm font-medium text-brand-900">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-brand-600">{hint}</span>}
    </label>
  );
}

export function Step({ number, title, description, children, muted }: {
  number: number; title: string; description?: ReactNode; children: ReactNode; muted?: boolean;
}) {
  return (
    <section className={`rounded-2xl border border-brand-100 bg-white shadow-sm ${muted ? "opacity-60" : ""}`}>
      <header className="flex items-start gap-3 border-b border-brand-100 px-4 py-3 sm:px-5">
        <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-800 text-sm font-semibold text-white">
          {number}
        </span>
        <div>
          <h3 className="font-display text-base font-semibold text-brand-900">
            <span className="sr-only">Paso {number}: </span>{title}
          </h3>
          {description && <p className="text-sm text-brand-700">{description}</p>}
        </div>
      </header>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

export function FileDrop({ file, disabled, onFile, onClear, maxRows = MAX_ROWS, unit = "alumnos" }: {
  file: ParsedFile | null; disabled: boolean; onFile: (file: File | undefined) => void; onClear: () => void;
  maxRows?: number; unit?: string;
}) {
  const inputId = useId();
  const [dragging, setDragging] = useState(false);
  if (file) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50/60 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-brand-900">{file.name}</p>
          <p className="text-xs text-brand-700">{file.rows.length} filas leídas</p>
        </div>
        <button type="button" className={secondaryBtn} disabled={disabled} onClick={onClear}>Cambiar archivo</button>
      </div>
    );
  }
  return (
    <label htmlFor={inputId}
      onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => { event.preventDefault(); setDragging(false); onFile(event.dataTransfer.files[0]); }}
      className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-4 py-8 text-center ${
        dragging ? "border-brand-600 bg-brand-50" : "border-brand-200 hover:border-brand-400 hover:bg-brand-50/50"
      }`}>
      <span aria-hidden="true" className="grid size-10 place-items-center rounded-full bg-brand-100 text-brand-800">
        <UploadIcon className="size-5" />
      </span>
      <span className="text-sm font-semibold text-brand-900">Arrastra el CSV aquí o haz clic para elegirlo</span>
      <span className="text-xs text-brand-700">Archivo .csv · hasta {maxRows} {unit} por lote</span>
      <input id={inputId} type="file" accept=".csv,text/csv" className="sr-only" disabled={disabled}
        onChange={(event) => { onFile(event.target.files?.[0]); event.target.value = ""; }} />
    </label>
  );
}

export function DataGrid<K extends string>({ rows, fields, labelOf, isDate, valuesOf, issuesOf, serverIssue, fileLine, excluded, problemCount, disabled, onEdit, onToggle }: {
  rows: number[];
  fields: K[];
  labelOf: (field: K) => string;
  /** Campos de fecha: se muestra la fecha interpretada debajo de la celda. */
  isDate?: (field: K) => boolean;
  valuesOf: (index: number) => Record<K, string>;
  issuesOf: (index: number) => Partial<Record<K, string>>;
  serverIssue: (index: number) => string | undefined;
  fileLine: (index: number) => number;
  excluded: Set<number>;
  problemCount: number;
  disabled: boolean;
  onEdit: (index: number, field: K, value: string) => void;
  onToggle: (index: number) => void;
}) {
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [page, setPage] = useState(0);
  const visible = onlyProblems
    ? rows.filter((i) => !excluded.has(i) && (Object.keys(issuesOf(i)).length > 0 || serverIssue(i)))
    : rows;
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const slice = visible.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);

  return (
    <div className="overflow-hidden rounded-xl border border-brand-100">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 bg-brand-50/60 px-3 py-2">
        <p className="text-sm font-semibold text-brand-900">
          Vista previa del archivo
          {problemCount > 0
            ? <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800 ring-1 ring-inset ring-red-200">{problemCount} por revisar</span>
            : <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-inset ring-emerald-200">Sin errores de formato</span>}
        </p>
        <label className="inline-flex items-center gap-2 text-xs text-brand-800">
          <input type="checkbox" className="focus-ring size-4 accent-brand-700" checked={onlyProblems}
            onChange={(event) => { setOnlyProblems(event.target.checked); setPage(0); }} />
          Solo filas con problemas
        </label>
      </div>
      {slice.length === 0 ? (
        <p className="p-4 text-sm text-brand-700">{onlyProblems ? "No hay filas con problemas." : "El archivo no tiene filas de datos."}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Filas del archivo; cada celda se puede corregir</caption>
            <thead className="bg-white text-xs font-semibold text-brand-900">
              <tr className="border-b border-brand-100">
                <th scope="col" className="w-16 px-3 py-2">Incluir</th>
                <th scope="col" className="w-14 px-2 py-2">Fila</th>
                {fields.map((field) => (
                  <th key={field} scope="col" className="min-w-36 px-2 py-2">{labelOf(field)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-50">
              {slice.map((index) => {
                const values = valuesOf(index);
                const rowIssues: Partial<Record<K, string>> = issuesOf(index);
                const isExcluded = excluded.has(index);
                const message = serverIssue(index);
                return (
                  <tr key={index} className={isExcluded ? "bg-slate-50 text-slate-400" : rowIssues && (Object.keys(rowIssues).length || message) ? "bg-red-50/40" : ""}>
                    <td className="px-3 py-1.5 align-top">
                      <input type="checkbox" className="focus-ring mt-2 size-4 accent-brand-700" checked={!isExcluded}
                        disabled={disabled} onChange={() => onToggle(index)}
                        aria-label={`Incluir fila ${fileLine(index)}`} />
                    </td>
                    <td className="px-2 py-1.5 pt-3 align-top text-xs tabular-nums text-brand-600">{fileLine(index)}</td>
                    {fields.map((field, column) => {
                      const issue = isExcluded ? undefined : rowIssues[field];
                      const date = isDate?.(field) && values[field] ? normalizeDate(values[field]) : null;
                      return (
                        <td key={field} className="px-2 py-1.5 align-top">
                          <input
                            value={values[field]}
                            disabled={disabled || isExcluded}
                            onChange={(event) => onEdit(index, field, event.target.value)}
                            aria-label={`${labelOf(field)}, fila ${fileLine(index)}`}
                            aria-invalid={issue ? true : undefined}
                            title={issue}
                            className={`focus-ring block min-h-9 w-full rounded-md border bg-white px-2 py-1 text-sm disabled:bg-transparent ${
                              issue ? "border-red-400 text-red-900" : "border-transparent hover:border-brand-200 focus:border-brand-300"
                            }`}
                          />
                          {issue && <span className="mt-0.5 block text-[11px] text-red-700">{issue}</span>}
                          {!issue && date && date !== values[field] && (
                            <span className="mt-0.5 block text-[11px] text-brand-600">{formatDateOnly(date)}</span>
                          )}
                          {column === 0 && message && !isExcluded && (
                            <span className="mt-0.5 block text-[11px] font-medium text-red-700">{message}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav aria-label="Páginas del archivo" className="flex items-center justify-end gap-2 border-t border-brand-100 px-3 py-2">
          <button type="button" className={linkBtn} disabled={current === 0} onClick={() => setPage(current - 1)}>
            <ChevronLeftIcon className="inline size-4" /> Anterior
          </button>
          <span className="text-xs tabular-nums text-brand-700">Página {current + 1} de {pages}</span>
          <button type="button" className={linkBtn} disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
            Siguiente <ChevronRightIcon className="inline size-4" />
          </button>
        </nav>
      )}
    </div>
  );
}

