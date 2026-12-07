import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { apiClient } from "../lib/apiClient";
import { autoMapAdmission, ADMISSION_FIELD_BY_KEY, ADMISSION_FIELDS, GROUP_LABELS, admissionRowIssues,
  buildAdmissionCsv, catalogRows, downloadCsv, fixedValueRows, sectionRows, templateRows,
  type AdmissionBatchInput, type AdmissionBatchPreview, type AdmissionBatchRow, type AdmissionGroup,
  type AdmissionMapping, type AdmissionRowValues } from "../lib/admissionImport";
import { defaultSchoolYear, money, type EnrollmentOptions } from "../lib/admissions";
import { useAdmissionCatalog } from "../lib/useAdmissionCatalog";
import { parseCsv, readFileText, type ParsedFile } from "../lib/csvImport";
import { useEnrollmentOptions } from "./AdmissionEnrollment";
import { DataGrid, Field, FileDrop, Step, inputClass, primaryBtn, secondaryBtn } from "./csvImportUi";
import { ChevronDownIcon, CloseIcon, DownloadIcon } from "./icons";
import { ErrorState, LoadingState } from "./States";

// Matrícula > Carga masiva: muchas fichas internas a la vez desde un CSV. Cada fila
// queda como una matrícula aprobada (alumno, tutor, inscripción en la sección y
// matrícula cobrada), igual que "Nueva matrícula". Nada se guarda hasta revisar
// la vista previa del servidor y confirmar.

const MAX_ROWS = 300;
const GROUPS: AdmissionGroup[] = ["s01", "s02", "s03", "s04", "s05", "s06", "s07", "s08", "s09", "pago"];
type AdmissionField = string;

const RESULT = {
  create: { label: "Alumno nuevo", className: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  link: { label: "Alumno existente", className: "bg-sky-50 text-sky-800 ring-sky-200" },
  error: { label: "Revisar", className: "bg-red-50 text-red-800 ring-red-200" },
};
const GUARDIAN = {
  create: "Nuevo en Tutores",
  reuse: "Ya existe en Tutores",
  batch: "El mismo de otra fila",
};

interface Reviewed {
  input: AdmissionBatchInput;
  result: AdmissionBatchPreview;
  rowIndexes: number[];
}

const today = () => new Date().toLocaleDateString("en-CA");

export function AdmissionImportPanel() {
  const client = useQueryClient();
  const [schoolYear, setSchoolYear] = useState(String(defaultSchoolYear()));
  const options = useEnrollmentOptions(Number(schoolYear));
  const [planId, setPlanId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [paidAt, setPaidAt] = useState(today);
  const [parsed, setParsed] = useState<ParsedFile | null>(null);
  const [fileError, setFileError] = useState("");
  const [mapping, setMapping] = useState<AdmissionMapping | null>(null);
  const [edits, setEdits] = useState<Record<number, Partial<AdmissionRowValues>>>({});
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [serverIssues, setServerIssues] = useState<Record<number, string>>({});
  const [reviewed, setReviewed] = useState<Reviewed>();
  const [success, setSuccess] = useState<{ created: number; fee: string }>();
  const gridRef = useRef<HTMLDivElement>(null);

  const plans = options.data?.plans ?? [];
  const plan = plans.find((p) => p.id === (planId || options.data?.default_plan_id));
  const sectionName = (id: string) => {
    const section = options.data?.sections.find((s) => s.id === id);
    return section ? [section.grade_level_name, section.name].filter(Boolean).join(" · ") : "";
  };

  // --- Archivo ya mapeado y corregido ---------------------------------------
  const allRows = parsed?.rows ?? [];
  const columnCount = Math.max(0, ...allRows.map((row) => row.length));
  const headers = Array.from({ length: columnCount }, (_, i) => allRows[0]?.[i] || `Columna ${i + 1}`);
  const dataRows = allRows.slice(1);
  const fileLine = (index: number) => index + 2;
  const valuesOf = (index: number): AdmissionRowValues => {
    const values: AdmissionRowValues = {};
    for (const field of ADMISSION_FIELDS) {
      const column = mapping?.[field.key];
      values[field.key] = edits[index]?.[field.key]
        ?? (column !== null && column !== undefined ? dataRows[index][column] ?? "" : "");
    }
    return values;
  };
  const rowValues = new Map(dataRows.map((_, i) => [i, valuesOf(i)]));
  const included = dataRows.map((_, i) => i).filter((i) => !excluded.has(i));
  const issues = new Map(dataRows.map((_, i) =>
    [i, admissionRowIssues(rowValues.get(i)!, { hasDefaultSection: Boolean(sectionId) })] as const));
  const rowsWithIssues = included.filter((i) => Object.keys(issues.get(i)!).length > 0 || serverIssues[i]);
  const activeFields = ADMISSION_FIELDS.filter((field) =>
    mapping?.[field.key] !== null || dataRows.some((_, i) => edits[i]?.[field.key])).map((field) => field.key);
  const mappingDuplicates = mapping
    ? Object.values(mapping).filter((v, i, all) => v !== null && all.indexOf(v) !== i) : [];
  const missingRequired = mapping
    ? ADMISSION_FIELDS.filter((field) => field.required && mapping[field.key] === null) : [];
  const unusedColumns = mapping ? headers.filter((_, i) => !Object.values(mapping).includes(i)) : [];

  function invalidateReview() {
    setReviewed(undefined);
    preview.reset();
    apply.reset();
  }

  function clearFile() {
    setParsed(null);
    setMapping(null);
    setEdits({});
    setExcluded(new Set());
    setServerIssues({});
    setFileError("");
    invalidateReview();
  }

  async function loadFile(file: File | undefined) {
    clearFile();
    setSuccess(undefined);
    if (!file) return;
    if (file.size > 1_000_000) {
      setFileError(`El archivo es demasiado grande. Divida el lote en archivos de hasta ${MAX_ROWS} fichas.`);
      return;
    }
    try {
      const { text, encodingFixed } = await readFileText(file);
      const { rows, delimiter } = parseCsv(text);
      if (rows.length < 2) {
        setFileError("El archivo no tiene fichas: la primera fila debe ser la de los nombres de columna.");
        return;
      }
      setMapping(autoMapAdmission(rows[0]));
      setParsed({ name: file.name, delimiter, rows, encodingFixed });
    } catch {
      setFileError("No se pudo leer el archivo. Guárdelo como CSV (UTF-8) e inténtelo de nuevo.");
    }
  }

  function editCell(index: number, field: AdmissionField, value: string) {
    setEdits((previous) => ({ ...previous, [index]: { ...previous[index], [field]: value } }));
    setServerIssues((previous) => {
      if (!(index in previous)) return previous;
      const next = { ...previous };
      delete next[index];
      return next;
    });
    invalidateReview();
  }

  function changeMapping(field: AdmissionField, column: number | null) {
    if (!mapping) return;
    setMapping({ ...mapping, [field]: column });
    setEdits((previous) => Object.fromEntries(Object.entries(previous).map(([key, values]) => {
      const next = { ...values };
      delete next[field];
      return [key, next];
    })));
    invalidateReview();
  }

  const preview = useMutation({
    mutationFn: async () => {
      const rowIndexes = included;
      const csvText = buildAdmissionCsv(rowIndexes.map((i) => rowValues.get(i)!), activeFields);
      if (new Blob([csvText]).size > 300_000) throw new Error("El lote supera 300 KB. Divídalo en dos archivos.");
      const input: AdmissionBatchInput = {
        school_year: Number(schoolYear),
        payment_plan_id: plan!.id,
        default_section_id: sectionId || null,
        paid_at: paidAt || null,
        csv_text: csvText,
      };
      const { data } = await apiClient.post<AdmissionBatchPreview>("/admissions/batch/preview", input);
      return { input, result: data, rowIndexes };
    },
    onSuccess: (value) => {
      setReviewed(value);
      const fromServer: Record<number, string> = {};
      for (const row of value.result.rows) {
        const index = value.rowIndexes[row.line - 2];
        if (row.action === "error" && index !== undefined) fromServer[index] = row.message ?? "Revise esta fila.";
      }
      setServerIssues(fromServer);
      requestAnimationFrame(() =>
        document.getElementById("admission-batch-review")?.scrollIntoView({ behavior: "smooth", block: "start" }));
    },
  });
  const apply = useMutation({
    mutationFn: async ({ input, result }: Reviewed) =>
      (await apiClient.post<AdmissionBatchPreview>("/admissions/batch/apply", {
        ...input, preview_token: result.preview_token,
      })).data,
    onSuccess: async (result) => {
      setSuccess({ created: result.created, fee: result.enrollment_fee });
      clearFile();
      await Promise.all(["admissions", "students", "guardians"].map((key) =>
        client.invalidateQueries({ queryKey: [key] })));
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
  });

  const busy = preview.isPending || apply.isPending;
  const setupMissing = options.data && (!options.data.academic_year_id || !options.data.year_open
    || options.data.sections.length === 0 || plans.length === 0);
  const canValidate = Boolean(plan) && !setupMissing && parsed !== null && included.length > 0
    && included.length <= MAX_ROWS && missingRequired.length === 0 && mappingDuplicates.length === 0
    && included.every((i) => Object.keys(issues.get(i)!).length === 0) && !busy;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-xl font-semibold text-brand-900">Carga masiva de matrículas</h2>
        <p className="mt-1 max-w-3xl text-sm text-brand-700">
          Registre muchas fichas a la vez desde un archivo CSV. Cada fila queda como una matrícula aprobada: el
          estudiante en Alumnos, su representante en Tutores, la inscripción en la sección y la matrícula cobrada en
          Contabilidad. Nada se guarda hasta que revise la vista previa y confirme.
        </p>
      </div>

      {success && (
        <div role="status" className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <p>
            <span className="font-semibold">Lote registrado.</span> {success.created}{" "}
            {success.created === 1 ? "matrícula aprobada" : "matrículas aprobadas"}, con{" "}
            {money(Number(success.fee) * success.created)} cobrados.{" "}
            <Link to="/admin/matricula" className="font-medium underline underline-offset-2">Ver solicitudes</Link>
          </p>
          <button type="button" aria-label="Cerrar aviso" onClick={() => setSuccess(undefined)}
            className="focus-ring grid size-8 shrink-0 place-items-center rounded-full hover:bg-emerald-100">
            <CloseIcon className="size-4" />
          </button>
        </div>
      )}

      {/* 1 ─ Lote */}
      <Step number={1} title="Año, plan y sección" description="Se aplican a todas las fichas del archivo.">
        <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <legend className="sr-only">Datos del lote</legend>
          <Field label="Año lectivo">
            <input type="number" min={2000} max={2100} className={`${inputClass} tabular-nums`} value={schoolYear}
              onChange={(event) => { setSchoolYear(event.target.value); setPlanId(""); setSectionId(""); invalidateReview(); }} />
          </Field>
          <Field label="Plan de pagos" hint={plan ? `Matrícula ${money(plan.enrollment_fee)}: primera cuota del plan.` : undefined}>
            <select className={inputClass} value={plan?.id ?? ""} disabled={plans.length === 0}
              onChange={(event) => { setPlanId(event.target.value); invalidateReview(); }}>
              {plans.length === 0 && <option value="">Sin planes</option>}
              {plans.map((option) => (
                <option key={option.id} value={option.id}>{option.name} ({money(option.enrollment_fee)})</option>
              ))}
            </select>
          </Field>
          <Field label="Sección por defecto" hint="Para las filas sin columna «sección».">
            <select className={inputClass} value={sectionId}
              onChange={(event) => { setSectionId(event.target.value); invalidateReview(); }}>
              <option value="">Ninguna: cada fila indica la suya</option>
              {options.data?.sections.map((section) => (
                <option key={section.id} value={section.id}>{sectionName(section.id)}</option>
              ))}
            </select>
          </Field>
          <Field label="Fecha de pago" hint="Fecha de los cobros de matrícula.">
            <input type="date" className={inputClass} value={paidAt}
              onChange={(event) => { setPaidAt(event.target.value); invalidateReview(); }} />
          </Field>
        </fieldset>
        {options.isLoading && <LoadingState />}
        {options.error && <ErrorState error={options.error} />}
        {setupMissing && options.data && (
          <p role="alert" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            {!options.data.academic_year_id
              ? `No existe el año académico ${schoolYear}. Créelo en Académico, con sus secciones, y su plan de pagos en Planes de pago.`
              : !options.data.year_open
                ? `El año académico ${options.data.academic_year_label} está cerrado.`
                : options.data.sections.length === 0
                  ? `El año ${options.data.academic_year_label} todavía no tiene secciones.`
                  : `El año ${options.data.academic_year_label} no tiene un plan de pagos activo con cuotas.`}
          </p>
        )}
      </Step>

      {/* 2 ─ Archivo */}
      <Step number={2} title="Archivo de fichas" description="Prepare el CSV con la plantilla y súbalo aquí.">
        <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
          <div className="space-y-3">
            <FileDrop disabled={busy} file={parsed} onFile={loadFile} onClear={clearFile} maxRows={MAX_ROWS} unit="fichas" />
            {fileError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{fileError}</p>}
            {parsed?.encodingFixed && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                El archivo no estaba en UTF-8; se leyó como Windows-1252. Revise que las tildes y la ñ se vean bien abajo.
              </p>
            )}
          </div>
          <ImportHelp options={options.data} schoolYear={schoolYear} />
        </div>
      </Step>

      {/* 3 ─ Columnas y datos */}
      {parsed && mapping && (
        <Step number={3} title="Revisar columnas y datos"
          description="Confirme qué columna del archivo corresponde a cada dato y corrija lo que haga falta. Los cambios no modifican su archivo.">
          <div className="space-y-5">
            <p className="text-xs text-brand-700">
              {dataRows.length} filas · separador «{parsed.delimiter === "\t" ? "tab" : parsed.delimiter}»
            </p>
            <p className="text-sm text-brand-800">
              {ADMISSION_FIELDS.filter((field) => mapping[field.key] !== null).length} de {ADMISSION_FIELDS.length} campos
              del formulario tienen columna en el archivo. Abra cada sección para revisarlos.
            </p>
            <div className="grid items-start gap-3 md:grid-cols-2">
              {GROUPS.map((group) => {
                const fields = ADMISSION_FIELDS.filter((field) => field.group === group);
                const mapped = fields.filter((field) => mapping[field.key] !== null).length;
                const missing = fields.some((field) => field.required && mapping[field.key] === null);
                return (
                <details key={group} open={missing} className="group rounded-xl border border-brand-100 bg-white">
                  <summary className="focus-ring flex cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 py-2.5 [&::-webkit-details-marker]:hidden">
                    <span className="text-sm font-semibold text-brand-900">{GROUP_LABELS[group]}</span>
                    <span className="flex items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${
                        missing ? "bg-red-50 text-red-800 ring-red-200"
                          : mapped === fields.length ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
                            : "bg-slate-50 text-slate-700 ring-slate-200"}`}>
                        {mapped}/{fields.length}
                      </span>
                      <ChevronDownIcon className="size-4 text-brand-700 motion-safe:transition-transform group-open:rotate-180" />
                    </span>
                  </summary>
                  <div className="space-y-2 border-t border-brand-100 p-3">
                    {ADMISSION_FIELDS.filter((field) => field.group === group).map((field) => {
                      const column = mapping[field.key];
                      const duplicated = column !== null && mappingDuplicates.includes(column);
                      return (
                        <label key={field.key} className="grid items-center gap-1 sm:grid-cols-[11rem_1fr] sm:gap-3">
                          <span className="text-sm text-brand-900">
                            {field.label}{field.required && <span className="text-red-700"> *</span>}
                          </span>
                          <select value={column ?? ""} disabled={busy}
                            onChange={(event) => changeMapping(field.key, event.target.value === "" ? null : Number(event.target.value))}
                            className={`${inputClass} min-h-9 py-1.5 ${duplicated || (field.required && column === null) ? "border-amber-400" : ""} ${column === null ? "text-brand-600" : ""}`}>
                            <option value="">— No incluir —</option>
                            {headers.map((header, i) => (
                              <option key={i} value={i}>
                                {header}{dataRows[0]?.[i] ? ` (ej. ${dataRows[0][i].slice(0, 24)})` : ""}
                              </option>
                            ))}
                          </select>
                        </label>
                      );
                    })}
                  </div>
                </details>
                );
              })}
            </div>
            {missingRequired.length > 0 && (
              <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                Indique qué columna contiene: {missingRequired.map((field) => field.label.toLowerCase()).join(", ")}.
              </p>
            )}
            {mappingDuplicates.length > 0 && (
              <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Una misma columna está asignada a dos datos. Revise los campos marcados.
              </p>
            )}
            {unusedColumns.length > 0 && (
              <p className="text-xs text-brand-700">Columnas del archivo que no se usarán: {unusedColumns.join(", ")}.</p>
            )}
            <div ref={gridRef} className="scroll-mt-4">
              <DataGrid
                rows={dataRows.map((_, i) => i)}
                fields={activeFields}
                labelOf={(field) => ADMISSION_FIELD_BY_KEY[field].label}
                isDate={(field) => ADMISSION_FIELD_BY_KEY[field].kind === "date"}
                valuesOf={(i) => rowValues.get(i)!}
                issuesOf={(i) => issues.get(i)!}
                serverIssue={(i) => serverIssues[i]}
                fileLine={fileLine}
                excluded={excluded}
                problemCount={rowsWithIssues.length}
                disabled={busy}
                onEdit={editCell}
                onToggle={(i) => {
                  setExcluded((previous) => {
                    const next = new Set(previous);
                    if (next.has(i)) next.delete(i);
                    else next.add(i);
                    return next;
                  });
                  invalidateReview();
                }}
              />
            </div>
            {included.length > MAX_ROWS && (
              <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
                Hay {included.length} fichas incluidas; el máximo por lote es {MAX_ROWS}. Excluya filas o divida el archivo.
              </p>
            )}
          </div>
        </Step>
      )}

      {/* Validación con el servidor */}
      <div className="flex flex-col gap-3 rounded-2xl border border-brand-100 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <p className="text-sm text-brand-700">
          {!plan || setupMissing
            ? "Complete el paso 1 para continuar."
            : !parsed
              ? "Suba el archivo de fichas (paso 2)."
              : rowsWithIssues.length > 0
                ? `Corrija o excluya ${rowsWithIssues.length} ${rowsWithIssues.length === 1 ? "fila marcada" : "filas marcadas"} en el paso 3.`
                : <>Se revisarán <strong>{included.length} fichas</strong> con el plan <strong>{plan.name}</strong>.</>}
        </p>
        <button type="button" className={primaryBtn} disabled={!canValidate} onClick={() => { invalidateReview(); preview.mutate(); }}>
          {preview.isPending ? "Validando…" : "Validar y ver vista previa"}
        </button>
      </div>
      {preview.isError && <ErrorState error={preview.error} />}

      {/* 4 ─ Vista previa */}
      {reviewed && (
        <ReviewStep
          reviewed={reviewed}
          fileLine={(line) => {
            const index = reviewed.rowIndexes[line - 2];
            return index === undefined ? line : fileLine(index);
          }}
          busy={busy}
          onFixErrors={() => gridRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
          onApply={() => apply.mutate(reviewed)}
          applyPending={apply.isPending}
          applyError={apply.isError ? apply.error : null}
          onRetry={() => { invalidateReview(); preview.mutate(); }}
        />
      )}
    </div>
  );
}

function ImportHelp({ options, schoolYear }: { options: EnrollmentOptions | undefined; schoolYear: string }) {
  const catalog = useAdmissionCatalog();
  return (
    <aside aria-label="Cómo preparar el archivo" className="space-y-3 rounded-xl border border-brand-100 bg-brand-50/50 p-4 text-sm">
      <p className="font-semibold text-brand-900">Plantilla y valores permitidos</p>
      <div className="grid gap-2">
        <button type="button" className={`${secondaryBtn} justify-start`}
          onClick={() => downloadCsv("matricula-fichas.csv", templateRows())}>
          <DownloadIcon className="size-4" />Plantilla con todas las columnas
        </button>
        <button type="button" className={`${secondaryBtn} justify-start`}
          onClick={() => downloadCsv("valores-permitidos.csv", fixedValueRows())}>
          <DownloadIcon className="size-4" />Valores de las listas fijas
        </button>
        <button type="button" className={`${secondaryBtn} justify-start`} disabled={!catalog.data}
          onClick={() => catalog.data && downloadCsv("bachilleratos.csv", catalogRows(catalog.data))}>
          <DownloadIcon className="size-4" />Bachilleratos y opciones
        </button>
        <button type="button" className={`${secondaryBtn} justify-start`} disabled={!options?.sections.length}
          onClick={() => options && downloadCsv(`secciones-${schoolYear}.csv`, sectionRows(options))}>
          <DownloadIcon className="size-4" />Secciones {schoolYear}
        </button>
      </div>
      <ul className="list-disc space-y-1.5 pl-4 text-xs text-brand-800">
        <li>Una fila por estudiante, con una columna por cada campo de la ficha (secciones 01 a 09). Solo {ADMISSION_FIELDS.filter((field) => field.required).length} son obligatorias; las demás pueden ir vacías.</li>
        <li>En columnas de lista (sexo, zona, turno, sí/no…) escriba uno de los valores del CSV de valores permitidos.</li>
        <li>Bachillerato, diplomado o especialidad y sección: copie el nombre o el código de los CSV de bachilleratos y de secciones.</li>
        <li>Hermanos: repita el DUI del representante y se registrará un solo tutor.</li>
        <li>En Excel use <em>Guardar como → CSV UTF-8</em>. Se acepta coma o punto y coma.</li>
      </ul>
      <details className="group">
        <summary className="focus-ring flex cursor-pointer list-none items-center justify-between rounded text-xs font-semibold text-brand-900 [&::-webkit-details-marker]:hidden">
          Ver todas las columnas
          <ChevronDownIcon className="size-4 motion-safe:transition-transform group-open:rotate-180" />
        </summary>
        <dl className="mt-2 max-h-96 space-y-2 overflow-auto pr-1 text-xs">
          {ADMISSION_FIELDS.map((field) => (
            <div key={field.key}>
              <dt className="font-mono font-semibold text-brand-900">
                {field.key}{field.required && <span className="font-sans text-red-700"> (obligatoria)</span>}
              </dt>
              <dd className="text-brand-700">
                {field.label}.{field.description && ` ${field.description}`}
                {field.values && ` Valores: ${field.values.map(([value]) => value).join(", ")}.`}
              </dd>
            </div>
          ))}
        </dl>
      </details>
    </aside>
  );
}

function ReviewStep({ reviewed, fileLine, busy, onFixErrors, onApply, applyPending, applyError, onRetry }: {
  reviewed: Reviewed;
  fileLine: (line: number) => number;
  busy: boolean;
  onFixErrors: () => void;
  onApply: () => void;
  applyPending: boolean;
  applyError: unknown;
  onRetry: () => void;
}) {
  const [filter, setFilter] = useState<"all" | "error">("all");
  const { rows, enrollment_fee: fee, plan_name: planName } = reviewed.result;
  const errors = rows.filter((row) => row.action === "error");
  const ok = rows.length - errors.length;
  const created = rows.filter((row) => row.action === "create").length;
  const newGuardians = rows.filter((row) => row.action !== "error" && row.guardian_action === "create").length;
  const total = Number(fee) * ok;
  const visible: AdmissionBatchRow[] = filter === "error" ? errors : rows;

  return (
    <div id="admission-batch-review" className="scroll-mt-4">
      <Step number={4} title="Vista previa y confirmación"
        description="Así quedará cada ficha. Revise los resultados antes de confirmar.">
        <div className="space-y-5">
          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {([
              ["Matrículas a registrar", ok, created ? `${created} alumnos nuevos` : null, ""],
              ["Tutores nuevos", newGuardians, null, ""],
              ["Total a cobrar", money(total), `${ok} × ${money(fee)} · ${planName}`, ""],
              ["Con errores", errors.length, null, errors.length ? "text-red-700" : ""],
            ] as const).map(([label, value, detail, tone]) => (
              <div key={label} className="rounded-xl border border-brand-100 p-3">
                <dt className="text-xs font-medium text-brand-700">{label}</dt>
                <dd className={`font-display text-2xl font-semibold tabular-nums ${tone || "text-brand-900"}`}>{value}</dd>
                {detail && <dd className="text-xs text-brand-700">{detail}</dd>}
              </div>
            ))}
          </dl>

          {errors.length > 0 && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
              <p>{errors.length === 1 ? "Hay 1 fila con errores" : `Hay ${errors.length} filas con errores`}. Corríjalas o exclúyalas y vuelva a validar; el lote no se puede confirmar con errores.</p>
              <button type="button" className={secondaryBtn} onClick={onFixErrors}>Corregir en el paso 3</button>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-brand-100">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 bg-brand-50/60 px-3 py-2">
              <p className="text-sm font-semibold text-brand-900">Detalle por ficha</p>
              <div role="group" aria-label="Filtrar detalle" className="inline-flex gap-1 rounded-full border border-brand-100 bg-white p-0.5">
                {([["all", `Todas (${rows.length})`], ["error", `Errores (${errors.length})`]] as const).map(([key, label]) => (
                  <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
                    className={`focus-ring min-h-8 rounded-full px-2.5 text-xs font-medium ${filter === key ? "bg-brand-800 text-white" : "text-brand-700 hover:bg-brand-50"}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="max-h-[32rem] overflow-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Resultado previsto por ficha</caption>
                <thead className="sticky top-0 bg-white text-xs font-semibold text-brand-900 shadow-[0_1px_0_var(--color-brand-100)]">
                  <tr>
                    {["Fila", "Estudiante", "Resultado", "Bachillerato y sección", "Representante", "Pago"].map((label) => (
                      <th key={label} scope="col" className="px-3 py-2">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-50">
                  {visible.map((row) => (
                    <tr key={row.line} className={row.action === "error" ? "bg-red-50/50" : ""}>
                      <td className="px-3 py-2 align-top text-xs tabular-nums text-brand-600">{fileLine(row.line)}</td>
                      <td className="px-3 py-2 align-top">
                        <p className="font-medium text-brand-900">{row.name || "—"}</p>
                        {row.student_number && <p className="text-xs tabular-nums text-brand-700">N.º {row.student_number}</p>}
                      </td>
                      <td className="px-3 py-2 align-top">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${RESULT[row.action].className}`}>
                          {RESULT[row.action].label}
                        </span>
                        {row.message && <p className={`mt-1 max-w-xs text-xs ${row.action === "error" ? "text-red-800" : "text-brand-700"}`}>{row.message}</p>}
                      </td>
                      <td className="px-3 py-2 align-top text-xs text-brand-800">
                        {row.academic && <p>{row.academic}</p>}
                        {row.section && <p className="font-medium text-brand-900">Sección {row.section}</p>}
                      </td>
                      <td className="px-3 py-2 align-top text-xs text-brand-800">
                        {row.guardian && <p className="font-medium text-brand-900">{row.guardian}</p>}
                        {row.guardian_action && <p>{GUARDIAN[row.guardian_action]}</p>}
                      </td>
                      <td className="px-3 py-2 align-top text-xs tabular-nums text-brand-800">{row.payment ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {applyError !== null && <ErrorState error={applyError} />}
          <div className="flex flex-col gap-3 border-t border-brand-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-brand-700">
              {errors.length > 0
                ? "Corrija los errores para poder confirmar."
                : <>Se registrarán <strong>{ok}</strong> matrículas aprobadas y se cobrarán <strong>{money(total)}</strong>.</>}
            </p>
            <div className="flex flex-wrap gap-2">
              {applyError !== null && (
                <button type="button" className={secondaryBtn} disabled={busy} onClick={onRetry}>Volver a validar</button>
              )}
              <button type="button" className={primaryBtn} disabled={busy || errors.length > 0 || ok === 0} onClick={onApply}>
                {applyPending ? "Registrando…" : `Confirmar y cobrar ${money(total)}`}
              </button>
            </div>
          </div>
        </div>
      </Step>
    </div>
  );
}
