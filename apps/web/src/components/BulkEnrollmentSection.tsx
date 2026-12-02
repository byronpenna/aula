import { useId, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import type { AcademicYear, GradeLevel, Section } from "../lib/types";
import { formatDateOnly } from "../lib/dates";
import {
  FIELD_BY_KEY, IMPORT_FIELDS, autoMap, buildCanonicalCsv, looksLikeHeader, normalizeDate, parseCsv,
  readFileText, rowIssues, type ImportField, type Mapping, type ParsedFile, type RowValues,
} from "../lib/csvImport";
import { DatePicker } from "./DatePicker";
import { ErrorState, LoadingState } from "./States";
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, DownloadIcon, UploadIcon } from "./icons";

interface Selection {
  yearId: string;
  sectionId: string;
}

interface BatchInput {
  target_section_id: string;
  source_section_id?: string;
  starts_on: string;
  include_courses: boolean;
  csv_text?: string;
}

interface FieldChange { field: string; label: string; current: string | null; incoming: string }

interface PreviewRow {
  line: number;
  student_number: string;
  name: string;
  action: keyof typeof ACTIONS;
  message: string | null;
  updates: FieldChange[];
  conflicts: FieldChange[];
}

interface BatchPreview {
  rows: PreviewRow[];
  course_count: number;
  preview_token: string;
  applied: number;
  updated: number;
}

interface ClosurePreview {
  year_label: string;
  status: string;
  students: number;
  courses: number;
}

const ACTIONS = {
  create: { label: "Crear y matricular", className: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  enroll: { label: "Matricular", className: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  transfer: { label: "Trasladar", className: "bg-sky-50 text-sky-800 ring-sky-200" },
  existing: { label: "Ya matriculado", className: "bg-slate-100 text-slate-700 ring-slate-200" },
  error: { label: "Revisar", className: "bg-red-50 text-red-800 ring-red-200" },
};

const MAX_ROWS = 300;
const PAGE_SIZE = 25;
const blankSelection = { yearId: "", sectionId: "" };
const inputClass =
  "focus-ring block min-h-10 w-full rounded-lg border border-brand-200 bg-white px-3 py-2 text-sm text-brand-900 shadow-xs hover:border-brand-300 disabled:bg-brand-50";
const primaryBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-brand-800 px-4 text-sm font-semibold text-white shadow-sm hover:bg-brand-900 disabled:cursor-not-allowed disabled:opacity-50";
const secondaryBtn =
  "focus-ring inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border border-brand-200 bg-white px-4 text-sm font-medium text-brand-800 hover:border-brand-300 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-50";
const linkBtn =
  "focus-ring rounded-full px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50";

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-sm font-medium text-brand-900">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-brand-600">{hint}</span>}
    </label>
  );
}

function Step({ number, title, description, children, muted }: {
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

export function BulkEnrollmentSection({ canEnroll, yearId }: { canEnroll: boolean; yearId: string }) {
  const { activeSchoolId, me } = useAuth();
  if (!activeSchoolId || !me) return null;
  return <SchoolEnrollmentPanel key={activeSchoolId + me.id} schoolId={activeSchoolId} userId={me.id} canEnroll={canEnroll} yearId={yearId} />;
}

function SchoolEnrollmentPanel({ schoolId, userId, canEnroll, yearId }: {
  schoolId: string; userId: string; canEnroll: boolean; yearId: string;
}) {
  const params = { school_id: schoolId };
  const [years, sections, grades] = useQueries({
    queries: [
      {
        queryKey: ["academic-years", schoolId, userId],
        queryFn: async ({ signal }) => (await apiClient.get<AcademicYear[]>("/academic-years", { params, signal })).data,
      },
      {
        queryKey: ["sections", schoolId, userId],
        queryFn: async ({ signal }) => (await apiClient.get<Section[]>("/sections", { params, signal })).data,
      },
      {
        queryKey: ["grade-levels", schoolId, userId],
        queryFn: async ({ signal }) => (await apiClient.get<GradeLevel[]>("/grade-levels", { params, signal })).data,
      },
    ],
  });
  if (years.isLoading || sections.isLoading || grades.isLoading) {
    return <LoadingState label="Cargando años y secciones…" />;
  }
  const error = years.error ?? sections.error ?? grades.error;
  if (error) return <ErrorState error={error} />;
  const yearOptions = [...(years.data ?? [])].sort((a, b) => b.starts_on.localeCompare(a.starts_on));
  return (
    <div className="space-y-8">
      {canEnroll && <EnrollmentBatch
        years={yearOptions} initialYearId={yearId} sections={sections.data ?? []} grades={grades.data ?? []} schoolId={schoolId}
      />}
      <YearClosure years={yearOptions} schoolId={schoolId} initialYearId={yearId} />
    </div>
  );
}

interface Reviewed {
  input: BatchInput;
  result: BatchPreview;
  // Para cada línea del CSV enviado (línea N = índice N - 2), la fila del archivo original.
  rowIndexes: number[];
}

function EnrollmentBatch({ years, sections, grades, schoolId, initialYearId }: {
  years: AcademicYear[]; sections: Section[]; grades: GradeLevel[]; schoolId: string; initialYearId: string;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"import" | "move">("import");
  const initialTarget = years.find((year) => year.id === initialYearId && year.status === "active");
  const [source, setSource] = useState({ ...blankSelection, yearId: initialYearId });
  const [target, setTarget] = useState({ ...blankSelection, yearId: initialTarget?.id ?? "" });
  const [start, setStart] = useState(initialTarget?.starts_on ?? "");
  const [includeCourses, setIncludeCourses] = useState(true);
  const [parsed, setParsed] = useState<ParsedFile | null>(null);
  const [fileError, setFileError] = useState("");
  const [hasHeader, setHasHeader] = useState(true);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [edits, setEdits] = useState<Record<number, Partial<RowValues>>>({});
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  const [serverIssues, setServerIssues] = useState<Record<number, string>>({});
  const [reviewed, setReviewed] = useState<Reviewed>();
  const [overwrite, setOverwrite] = useState<Set<string>>(new Set());
  const [success, setSuccess] = useState<{ applied: number; updated: number }>();
  const gridRef = useRef<HTMLDivElement>(null);
  const params = { school_id: schoolId };
  const transfer = mode === "move" && source.yearId !== "" && source.yearId === target.yearId;

  // --- Datos del archivo ya mapeados y corregidos -------------------------------
  const allRows = parsed?.rows ?? [];
  const columnCount = Math.max(0, ...allRows.map((row) => row.length));
  const headers = hasHeader && allRows[0]
    ? Array.from({ length: columnCount }, (_, i) => allRows[0][i] || `Columna ${i + 1}`)
    : Array.from({ length: columnCount }, (_, i) => `Columna ${i + 1}`);
  const dataRows = hasHeader ? allRows.slice(1) : allRows;
  const fileLine = (index: number) => index + (hasHeader ? 2 : 1);
  const valuesOf = (index: number): RowValues => {
    const values = {} as RowValues;
    for (const field of IMPORT_FIELDS) {
      const column = mapping?.[field.key];
      values[field.key] = edits[index]?.[field.key] ?? (column !== null && column !== undefined ? dataRows[index][column] ?? "" : "");
    }
    return values;
  };
  const included = dataRows.map((_, i) => i).filter((i) => !excluded.has(i));
  const rowValues = new Map(dataRows.map((_, i) => [i, valuesOf(i)]));
  const counts = new Map<string, number>();
  for (const i of included) {
    const number = rowValues.get(i)!.matricula;
    if (number) counts.set(number, (counts.get(number) ?? 0) + 1);
  }
  const issues = new Map(dataRows.map((_, i) => {
    const values = rowValues.get(i)!;
    return [i, rowIssues(values, (counts.get(values.matricula) ?? 0) > 1)] as const;
  }));
  const rowsWithIssues = included.filter((i) => Object.keys(issues.get(i)!).length > 0 || serverIssues[i]);
  const activeFields = IMPORT_FIELDS.filter((field) =>
    mapping?.[field.key] !== null || dataRows.some((_, i) => edits[i]?.[field.key])).map((field) => field.key);
  const mappingDuplicates = mapping
    ? Object.values(mapping).filter((v, i, all) => v !== null && all.indexOf(v) !== i) : [];
  const unusedColumns = mapping
    ? headers.filter((_, i) => !Object.values(mapping).includes(i)) : [];

  function invalidateReview() {
    setReviewed(undefined);
    setSuccess(undefined);
    setOverwrite(new Set());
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
    if (!file) return;
    if (file.size > 1_000_000) {
      setFileError("El archivo es demasiado grande. Divide el lote en archivos de hasta 300 alumnos.");
      return;
    }
    try {
      const { text, encodingFixed } = await readFileText(file);
      const { rows, delimiter } = parseCsv(text);
      if (rows.length === 0) {
        setFileError("El archivo está vacío.");
        return;
      }
      const header = looksLikeHeader(rows[0]);
      setHasHeader(header);
      setMapping(header ? autoMap(rows[0]) : { ...autoMap([]), matricula: 0, nombres: rows[0].length > 1 ? 1 : null, apellidos: rows[0].length > 2 ? 2 : null });
      setParsed({ name: file.name, delimiter, rows, encodingFixed });
    } catch {
      setFileError("No se pudo leer el archivo. Guárdalo como CSV (UTF-8) e inténtalo de nuevo.");
    }
  }

  function editCell(index: number, field: ImportField, value: string) {
    setEdits((previous) => ({ ...previous, [index]: { ...previous[index], [field]: value } }));
    setServerIssues((previous) => {
      if (!(index in previous)) return previous;
      const next = { ...previous };
      delete next[index];
      return next;
    });
    invalidateReview();
  }

  function changeMapping(field: ImportField, column: number | null) {
    if (!mapping) return;
    setMapping({ ...mapping, [field]: column });
    // Las correcciones manuales de ese campo se basaban en la columna anterior.
    setEdits((previous) => Object.fromEntries(Object.entries(previous).map(([key, values]) => {
      const next = { ...values };
      delete next[field];
      return [key, next];
    })));
    invalidateReview();
  }

  const preview = useMutation({
    mutationFn: async () => {
      let csvText: string | undefined;
      let rowIndexes: number[] = [];
      if (parsed && mapping) {
        rowIndexes = included;
        csvText = buildCanonicalCsv(rowIndexes.map((i) => rowValues.get(i)!), activeFields);
        if (new Blob([csvText]).size > 120000) throw new Error("El lote supera 120 KB. Divídelo en dos archivos.");
      }
      const input: BatchInput = {
        target_section_id: target.sectionId,
        source_section_id: mode === "move" ? source.sectionId : undefined,
        starts_on: start,
        include_courses: includeCourses,
        csv_text: csvText,
      };
      const { data } = await apiClient.post<BatchPreview>("/enrollments/batch/preview", input, { params });
      return { input, result: data, rowIndexes };
    },
    onSuccess: (value) => {
      setReviewed(value);
      setOverwrite(new Set());
      const fromServer: Record<number, string> = {};
      for (const row of value.result.rows) {
        const index = value.rowIndexes[row.line - 2];
        if (row.action === "error" && index !== undefined) fromServer[index] = row.message ?? "Revisa esta fila.";
      }
      setServerIssues(fromServer);
    },
  });
  const apply = useMutation({
    mutationFn: async ({ input, result }: Reviewed) =>
      (await apiClient.post<BatchPreview>("/enrollments/batch/apply", {
        ...input,
        preview_token: result.preview_token,
        overwrite_student_numbers: [...overwrite],
      }, { params })).data,
    onSuccess: async (result) => {
      setSuccess({ applied: result.applied, updated: result.updated });
      setReviewed(undefined);
      setParsed(null);
      setMapping(null);
      setEdits({});
      setExcluded(new Set());
      await Promise.all(["students", "courses", "academic-years", "reports", "guardians"].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] })));
    },
  });

  const busy = preview.isPending || apply.isPending;
  const destinationReady = Boolean(target.sectionId && start && (mode === "import" || source.sectionId));
  const fileReady = mode === "move" || (parsed !== null && included.length > 0);
  const canValidate = destinationReady && fileReady && !busy && (!parsed || (
    mapping?.matricula !== null && mappingDuplicates.length === 0 && included.length <= MAX_ROWS &&
    included.every((i) => Object.keys(issues.get(i)!).length === 0)
  ));

  function changeTarget(next: Selection) {
    if (next.yearId !== target.yearId) {
      const year = years.find((candidate) => candidate.id === next.yearId);
      const today = new Date();
      const localDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      setStart(year && mode === "move" && source.yearId === year.id && localDate >= year.starts_on && localDate <= year.ends_on
        ? localDate : year?.starts_on ?? "");
    }
    setTarget(next);
    invalidateReview();
  }

  const sectionLabel = (id: string) => {
    const section = sections.find((s) => s.id === id);
    return section ? `${grades.find((g) => g.id === section.grade_level_id)?.name ?? "Grado"} · ${section.name}` : "";
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-xl font-semibold text-brand-900">Matrícula masiva</h2>
        <p className="mt-1 max-w-3xl text-sm text-brand-700">
          Matricula a muchos alumnos a la vez desde un archivo CSV, o promueve/traslada una sección completa.
          Nada se guarda hasta que revises la vista previa y confirmes.
        </p>
      </div>

      {success && (
        <div role="status" className="flex items-start justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <p>
            <span className="font-semibold">Lote registrado.</span> {success.applied}{" "}
            {success.applied === 1 ? "matrícula nueva" : "matrículas nuevas"}
            {success.updated > 0 && <> · {success.updated} {success.updated === 1 ? "expediente actualizado" : "expedientes actualizados"}</>}.
          </p>
          <button type="button" aria-label="Cerrar aviso" onClick={() => setSuccess(undefined)}
            className="focus-ring grid size-8 shrink-0 place-items-center rounded-full hover:bg-emerald-100">
            <CloseIcon className="size-4" />
          </button>
        </div>
      )}

      {/* 1 ─ Qué hacer y a dónde */}
      <Step number={1} title="Operación y destino" description="Elige qué quieres hacer y en qué sección quedarán los alumnos.">
        <fieldset disabled={busy} className="space-y-4">
          <legend className="sr-only">Operación</legend>
          <div role="radiogroup" aria-label="Operación" className="grid gap-2 sm:grid-cols-2">
            {([
              ["import", "Importar desde CSV", "Alumnos nuevos o existentes, a partir de un archivo."],
              ["move", "Promover o trasladar", "Mover alumnos desde otra sección (mismo año u otro)."],
            ] as const).map(([value, title, text]) => (
              <button key={value} type="button" role="radio" aria-checked={mode === value}
                onClick={() => { setMode(value); clearFile(); }}
                className={`focus-ring rounded-xl border p-3 text-left ${
                  mode === value ? "border-brand-700 bg-brand-50 ring-1 ring-brand-700" : "border-brand-100 hover:border-brand-300"
                }`}>
                <span className="block text-sm font-semibold text-brand-900">{title}</span>
                <span className="block text-xs text-brand-700">{text}</span>
              </button>
            ))}
          </div>
          {mode === "move" && (
            <SectionFields label="Origen" value={source} years={years} sections={sections} grades={grades}
              onChange={(value) => { setSource(value); invalidateReview(); }} />
          )}
          <SectionFields label="Destino" value={target} years={years.filter((year) => year.status === "active")}
            sections={sections.filter((section) => section.status === "active")} grades={grades}
            onChange={changeTarget} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={transfer ? "Fecha del traslado" : "Fecha de inicio de matrícula"}
              hint="Debe estar dentro del año de destino.">
              <DatePicker className={inputClass} value={start} onChange={(value) => { setStart(value); invalidateReview(); }} aria-required />
            </Field>
            <label className="flex items-start gap-2.5 self-center rounded-xl bg-brand-50/60 p-3 text-sm text-brand-900">
              <input type="checkbox" className="focus-ring mt-0.5 size-4 accent-brand-700" checked={includeCourses}
                onChange={(event) => { setIncludeCourses(event.target.checked); invalidateReview(); }} />
              <span>
                Inscribir en todos los cursos activos de la sección destino
                <span className="block text-xs text-brand-700">Los cursos deben tener docente asignado.</span>
              </span>
            </label>
          </div>
          {mode === "move" && (
            <p className="rounded-lg bg-brand-50/60 px-3 py-2 text-xs text-brand-800">
              Dentro del mismo año se registra un <strong>traslado</strong>; hacia otro año se crea una <strong>matrícula nueva</strong> y se
              conserva el historial.
            </p>
          )}
        </fieldset>
      </Step>

      {/* 2 ─ Archivo */}
      <Step number={2} title={mode === "import" ? "Archivo de alumnos" : "Archivo para elegir alumnos (opcional)"}
        description={mode === "import"
          ? "Prepara el CSV con la plantilla y súbelo aquí."
          : "Sin archivo se incluyen todos los alumnos activos de la sección de origen. Con archivo, solo las matrículas que contenga."}>
        <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
          <div className="space-y-3">
            <FileDrop disabled={busy} file={parsed} onFile={loadFile} onClear={clearFile} />
            {fileError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{fileError}</p>}
            {parsed?.encodingFixed && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                El archivo no estaba en UTF-8; se leyó como Windows-1252. Revisa que las tildes y la ñ se vean bien abajo.
              </p>
            )}
          </div>
          <ImportHelp />
        </div>
      </Step>

      {/* 3 ─ Mapeo y corrección */}
      {parsed && mapping && (
        <Step number={3} title="Revisar columnas y datos"
          description="Confirma qué columna del archivo corresponde a cada dato y corrige lo que haga falta. Los cambios no modifican tu archivo.">
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-sm text-brand-900">
                <input type="checkbox" className="focus-ring size-4 accent-brand-700" checked={hasHeader}
                  onChange={(event) => {
                    setHasHeader(event.target.checked);
                    setEdits({});
                    setExcluded(new Set());
                    setServerIssues({});
                    if (event.target.checked) setMapping(autoMap(allRows[0]));
                    invalidateReview();
                  }} />
                La primera fila contiene los nombres de las columnas
              </label>
              <span className="text-xs text-brand-700">
                {dataRows.length} filas · separador «{parsed.delimiter === "\t" ? "tab" : parsed.delimiter}»
              </span>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {(["alumno", "tutor"] as const).map((group) => (
                <fieldset key={group} className="rounded-xl border border-brand-100 p-3">
                  <legend className="px-1 text-sm font-semibold text-brand-900">{group === "alumno" ? "Datos del alumno" : "Tutor principal (opcional)"}</legend>
                  <div className="space-y-2">
                    {IMPORT_FIELDS.filter((field) => field.group === group).map((field) => {
                      const column = mapping[field.key];
                      const duplicated = column !== null && mappingDuplicates.includes(column);
                      return (
                        <label key={field.key} className="grid items-center gap-1 sm:grid-cols-[10rem_1fr] sm:gap-3">
                          <span className="text-sm text-brand-900">
                            {field.label}{field.required && <span className="text-red-700"> *</span>}
                          </span>
                          <select value={column ?? ""} disabled={busy}
                            onChange={(event) => changeMapping(field.key, event.target.value === "" ? null : Number(event.target.value))}
                            className={`${inputClass} min-h-9 py-1.5 ${duplicated ? "border-amber-400" : ""} ${column === null ? "text-brand-600" : ""}`}>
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
                </fieldset>
              ))}
            </div>
            {mapping.matricula === null && (
              <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">Indica qué columna contiene la matrícula.</p>
            )}
            {mappingDuplicates.length > 0 && (
              <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Una misma columna está asignada a dos datos. Revisa los campos marcados.
              </p>
            )}
            {unusedColumns.length > 0 && (
              <p className="text-xs text-brand-700">Columnas del archivo que no se usarán: {unusedColumns.join(", ")}.</p>
            )}

            <div ref={gridRef} className="scroll-mt-4">
              <DataGrid
                rows={dataRows.map((_, i) => i)}
                fields={activeFields}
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
                Hay {included.length} alumnos incluidos; el máximo por lote es {MAX_ROWS}. Excluye filas o divide el archivo.
              </p>
            )}
          </div>
        </Step>
      )}

      {/* Validación con el servidor */}
      <div className="flex flex-col gap-3 rounded-2xl border border-brand-100 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <p className="text-sm text-brand-700">
          {!destinationReady
            ? "Completa el paso 1 para continuar."
            : !fileReady
              ? "Sube el archivo de alumnos (paso 2)."
              : parsed && rowsWithIssues.length > 0
                ? `Corrige o excluye ${rowsWithIssues.length} ${rowsWithIssues.length === 1 ? "fila marcada" : "filas marcadas"} en el paso 3.`
                : <>Se revisará {parsed ? <strong>{included.length} alumnos</strong> : "la sección de origen completa"} hacia <strong>{sectionLabel(target.sectionId)}</strong>.</>}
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
          overwrite={overwrite}
          setOverwrite={setOverwrite}
          busy={busy}
          onFixErrors={parsed ? () => gridRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }) : undefined}
          onApply={() => apply.mutate(reviewed)}
          applyPending={apply.isPending}
          applyError={apply.isError ? apply.error : null}
          onRetry={() => { invalidateReview(); preview.mutate(); }}
        />
      )}
    </div>
  );
}

function FileDrop({ file, disabled, onFile, onClear }: {
  file: ParsedFile | null; disabled: boolean; onFile: (file: File | undefined) => void; onClear: () => void;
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
      <span className="text-xs text-brand-700">Archivo .csv · hasta {MAX_ROWS} alumnos por lote</span>
      <input id={inputId} type="file" accept=".csv,text/csv" className="sr-only" disabled={disabled}
        onChange={(event) => { onFile(event.target.files?.[0]); event.target.value = ""; }} />
    </label>
  );
}

function ImportHelp() {
  return (
    <aside aria-label="Cómo preparar el archivo" className="space-y-3 rounded-xl border border-brand-100 bg-brand-50/50 p-4 text-sm">
      <p className="font-semibold text-brand-900">Plantillas de ejemplo</p>
      <div className="grid gap-2">
        <a href="/plantillas/matricula-completa.csv" download className={`${secondaryBtn} justify-start`}>
          <DownloadIcon className="size-4" />Datos completos (alumno + tutor)
        </a>
        <a href="/plantillas/matricula-basica.csv" download className={`${secondaryBtn} justify-start`}>
          <DownloadIcon className="size-4" />Datos básicos (matrícula y nombre)
        </a>
      </div>
      <ul className="list-disc space-y-1.5 pl-4 text-xs text-brand-800">
        <li><strong>Solo la matrícula es obligatoria.</strong> Si el alumno ya existe, basta con ella.</li>
        <li>Para un alumno <strong>nuevo</strong> incluye nombres y apellidos.</li>
        <li>Hermanos con el mismo tutor: repite el DUI o el correo del tutor y se creará una sola ficha.</li>
        <li>Si el alumno o el tutor ya tienen datos distintos, te preguntaremos si conservarlos o reemplazarlos.</li>
        <li>En Excel usa <em>Guardar como → CSV UTF-8</em>. Se acepta coma o punto y coma.</li>
        <li>Fechas como 14/03/2015 o 2015-03-14.</li>
      </ul>
      <details className="group">
        <summary className="focus-ring flex cursor-pointer list-none items-center justify-between rounded text-xs font-semibold text-brand-900 [&::-webkit-details-marker]:hidden">
          Ver todas las columnas
          <ChevronDownIcon className="size-4 motion-safe:transition-transform group-open:rotate-180" />
        </summary>
        <dl className="mt-2 space-y-2 text-xs">
          {IMPORT_FIELDS.map((field) => (
            <div key={field.key}>
              <dt className="font-mono font-semibold text-brand-900">
                {field.key}{field.required && <span className="font-sans text-red-700"> (obligatoria)</span>}
              </dt>
              <dd className="text-brand-700">{field.description} Ej.: {field.example}</dd>
            </div>
          ))}
        </dl>
      </details>
    </aside>
  );
}

function DataGrid({ rows, fields, valuesOf, issuesOf, serverIssue, fileLine, excluded, problemCount, disabled, onEdit, onToggle }: {
  rows: number[];
  fields: ImportField[];
  valuesOf: (index: number) => RowValues;
  issuesOf: (index: number) => Partial<Record<ImportField, string>>;
  serverIssue: (index: number) => string | undefined;
  fileLine: (index: number) => number;
  excluded: Set<number>;
  problemCount: number;
  disabled: boolean;
  onEdit: (index: number, field: ImportField, value: string) => void;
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
                  <th key={field} scope="col" className="min-w-36 px-2 py-2">{FIELD_BY_KEY[field].label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-50">
              {slice.map((index) => {
                const values = valuesOf(index);
                const rowIssues = issuesOf(index);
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
                      const date = field === "fecha_nacimiento" && values[field] ? normalizeDate(values[field]) : null;
                      return (
                        <td key={field} className="px-2 py-1.5 align-top">
                          <input
                            value={values[field]}
                            disabled={disabled || isExcluded}
                            onChange={(event) => onEdit(index, field, event.target.value)}
                            aria-label={`${FIELD_BY_KEY[field].label}, fila ${fileLine(index)}`}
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

function formatChange(field: string, value: string | null) {
  if (value === null) return "—";
  return field === "fecha_nacimiento" ? formatDateOnly(value) : value;
}

function ReviewStep({ reviewed, fileLine, overwrite, setOverwrite, busy, onFixErrors, onApply, applyPending, applyError, onRetry }: {
  reviewed: Reviewed;
  fileLine: (line: number) => number;
  overwrite: Set<string>;
  setOverwrite: (value: Set<string>) => void;
  busy: boolean;
  onFixErrors?: () => void;
  onApply: () => void;
  applyPending: boolean;
  applyError: unknown;
  onRetry: () => void;
}) {
  const [filter, setFilter] = useState<"all" | "error" | "changes">("all");
  const rows = reviewed.result.rows;
  const errors = rows.filter((row) => row.action === "error");
  const conflictRows = rows.filter((row) => row.action !== "error" && row.conflicts.length > 0);
  const enrollCount = rows.filter((row) => ["create", "enroll", "transfer"].includes(row.action)).length;
  const createCount = rows.filter((row) => row.action === "create").length;
  const existingCount = rows.filter((row) => row.action === "existing").length;
  const updateCount = rows.filter((row) => row.action !== "error" && row.action !== "create" &&
    (row.updates.length > 0 || (row.conflicts.length > 0 && overwrite.has(row.student_number)))).length;
  const nothingToDo = enrollCount === 0 && updateCount === 0;
  const visible = filter === "error" ? errors : filter === "changes"
    ? rows.filter((row) => row.updates.length > 0 || row.conflicts.length > 0) : rows;

  function choose(number: string, value: boolean) {
    const next = new Set(overwrite);
    if (value) next.add(number);
    else next.delete(number);
    setOverwrite(next);
  }

  return (
    <Step number={4} title="Vista previa y confirmación"
      description="Así quedará el lote. Revisa los resultados y decide qué hacer con los datos distintos a los registrados.">
      <div className="space-y-5">
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            ["Por matricular", enrollCount, createCount ? `${createCount} alumnos nuevos` : null, ""],
            ["Ya matriculados", existingCount, null, ""],
            ["Expedientes a actualizar", updateCount, null, ""],
            ["Con errores", errors.length, null, errors.length ? "text-red-700" : ""],
          ].map(([label, value, detail, tone]) => (
            <div key={label as string} className="rounded-xl border border-brand-100 p-3">
              <dt className="text-xs font-medium text-brand-700">{label}</dt>
              <dd className={`font-display text-2xl font-semibold tabular-nums ${tone || "text-brand-900"}`}>{value}</dd>
              {detail && <dd className="text-xs text-brand-700">{detail}</dd>}
            </div>
          ))}
        </dl>
        {reviewed.result.course_count > 0 && (
          <p className="text-sm text-brand-700">Cada alumno matriculado se inscribirá en {reviewed.result.course_count} cursos de la sección destino.</p>
        )}

        {errors.length > 0 && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            <p>{errors.length === 1 ? "Hay 1 fila con errores" : `Hay ${errors.length} filas con errores`}. Corrígelas o exclúyelas y vuelve a validar; el lote no se puede confirmar con errores.</p>
            {onFixErrors && <button type="button" className={secondaryBtn} onClick={onFixErrors}>Corregir en el paso 3</button>}
          </div>
        )}

        {conflictRows.length > 0 && (
          <section aria-labelledby="conflicts-heading" className="rounded-xl border border-amber-200 bg-amber-50/50">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 px-4 py-3">
              <div>
                <h4 id="conflicts-heading" className="text-sm font-semibold text-amber-950">
                  Datos distintos a los registrados ({conflictRows.length} {conflictRows.length === 1 ? "alumno" : "alumnos"})
                </h4>
                <p className="text-xs text-amber-900">Por defecto se conserva lo que ya está en el sistema. Elige «Usar archivo» para reemplazarlo.</p>
              </div>
              <div className="flex gap-1">
                <button type="button" className={linkBtn} onClick={() => setOverwrite(new Set())}>Conservar todo</button>
                <button type="button" className={linkBtn} onClick={() => setOverwrite(new Set(conflictRows.map((row) => row.student_number)))}>
                  Usar archivo en todos
                </button>
              </div>
            </header>
            <ul className="divide-y divide-amber-200">
              {conflictRows.map((row) => {
                const replace = overwrite.has(row.student_number);
                return (
                  <li key={row.line} className="grid gap-3 px-4 py-3 lg:grid-cols-[14rem_1fr_auto] lg:items-start">
                    <div>
                      <p className="text-sm font-semibold text-brand-900">{row.name || "Sin nombre"}</p>
                      <p className="text-xs tabular-nums text-brand-700">Matrícula {row.student_number} · fila {fileLine(row.line)}</p>
                    </div>
                    <table className="w-full text-xs">
                      <thead className="sr-only"><tr><th>Dato</th><th>Registrado</th><th>En archivo</th></tr></thead>
                      <tbody>
                        {row.conflicts.map((change) => (
                          <tr key={change.field}>
                            <th scope="row" className="w-36 py-0.5 pr-2 text-left font-medium text-brand-800">{change.label}</th>
                            <td className={`py-0.5 pr-2 ${replace ? "text-brand-500 line-through" : "font-semibold text-brand-900"}`}>
                              {formatChange(change.field, change.current)}
                            </td>
                            <td aria-hidden="true" className="px-1 text-brand-500">→</td>
                            <td className={`py-0.5 ${replace ? "font-semibold text-brand-900" : "text-brand-500"}`}>
                              {formatChange(change.field, change.incoming)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div role="radiogroup" aria-label={`Datos de ${row.name || row.student_number}`}
                      className="inline-flex w-fit gap-1 rounded-full border border-amber-200 bg-white p-1">
                      {([[false, "Conservar"], [true, "Usar archivo"]] as const).map(([value, label]) => (
                        <button key={label} type="button" role="radio" aria-checked={replace === value} disabled={busy}
                          onClick={() => choose(row.student_number, value)}
                          className={`focus-ring min-h-8 rounded-full px-3 text-xs font-medium ${
                            replace === value ? "bg-brand-800 text-white" : "text-brand-700 hover:bg-brand-50"
                          }`}>
                          {label}
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {rows.length === 0 ? (
          <p className="rounded-xl bg-brand-50 p-4 text-sm text-brand-700">La sección de origen no tiene matrículas activas.</p>
        ) : (
          <div className="overflow-hidden rounded-xl border border-brand-100">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 bg-brand-50/60 px-3 py-2">
              <p className="text-sm font-semibold text-brand-900">Detalle por alumno</p>
              <div role="group" aria-label="Filtrar detalle" className="inline-flex gap-1 rounded-full border border-brand-100 bg-white p-0.5">
                {([["all", `Todos (${rows.length})`], ["error", `Errores (${errors.length})`], ["changes", "Con cambios de datos"]] as const).map(([key, label]) => (
                  <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
                    className={`focus-ring min-h-8 rounded-full px-2.5 text-xs font-medium ${filter === key ? "bg-brand-800 text-white" : "text-brand-700 hover:bg-brand-50"}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="max-h-[28rem] overflow-auto">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Resultado previsto por alumno</caption>
                <thead className="sticky top-0 bg-white text-xs font-semibold text-brand-900 shadow-[0_1px_0_var(--color-brand-100)]">
                  <tr>
                    {["Fila", "Matrícula", "Alumno", "Resultado", "Datos"].map((label) => (
                      <th key={label} scope="col" className="px-3 py-2">{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-50">
                  {visible.map((row) => (
                    <tr key={row.line} className={row.action === "error" ? "bg-red-50/50" : ""}>
                      <td className="px-3 py-2 align-top text-xs tabular-nums text-brand-600">{fileLine(row.line)}</td>
                      <td className="px-3 py-2 align-top tabular-nums">{row.student_number || "—"}</td>
                      <td className="px-3 py-2 align-top">{row.name || <span className="text-brand-600">—</span>}</td>
                      <td className="px-3 py-2 align-top">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${ACTIONS[row.action].className}`}>
                          {ACTIONS[row.action].label}
                        </span>
                        {row.message && <p className={`mt-1 text-xs ${row.action === "error" ? "text-red-800" : "text-brand-700"}`}>{row.message}</p>}
                      </td>
                      <td className="px-3 py-2 align-top text-xs text-brand-800">
                        {row.updates.map((change) => (
                          <p key={change.field}>
                            <span className="text-emerald-700">+</span> {change.label}: {formatChange(change.field, change.incoming)}
                          </p>
                        ))}
                        {row.conflicts.length > 0 && (
                          <p className="text-amber-800">
                            {row.conflicts.length} {row.conflicts.length === 1 ? "dato distinto" : "datos distintos"} ·{" "}
                            {overwrite.has(row.student_number) ? "se usará el archivo" : "se conserva lo registrado"}
                          </p>
                        )}
                        {row.updates.length === 0 && row.conflicts.length === 0 && <span className="text-brand-500">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {applyError !== null && <ErrorState error={applyError} />}
        <div className="flex flex-col gap-3 border-t border-brand-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-brand-700">
            {errors.length > 0
              ? "Corrige los errores para poder confirmar."
              : nothingToDo
                ? "No hay cambios que registrar en este lote."
                : <>Se registrarán <strong>{enrollCount}</strong> matrículas{updateCount > 0 && <> y se actualizarán <strong>{updateCount}</strong> expedientes</>}.</>}
          </p>
          <div className="flex flex-wrap gap-2">
            {applyError !== null && (
              <button type="button" className={secondaryBtn} disabled={busy} onClick={onRetry}>Volver a validar</button>
            )}
            <button type="button" className={primaryBtn} disabled={busy || errors.length > 0 || nothingToDo} onClick={onApply}>
              {applyPending ? "Registrando…" : "Confirmar lote"}
            </button>
          </div>
        </div>
      </div>
    </Step>
  );
}

function SectionFields({ label, value, years, sections, grades, onChange }: {
  label: string; value: Selection; years: AcademicYear[]; sections: Section[]; grades: GradeLevel[];
  onChange: (value: Selection) => void;
}) {
  const options = sections.filter((section) => section.academic_year_id === value.yearId);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label={`Año de ${label.toLowerCase()}`}>
        <select required className={inputClass} value={value.yearId}
          onChange={(event) => onChange({ yearId: event.target.value, sectionId: "" })}>
          <option value="">Selecciona un año…</option>
          {years.map((year) => <option key={year.id} value={year.id}>{year.label}</option>)}
        </select>
      </Field>
      <Field label={`Sección de ${label.toLowerCase()}`}
        hint={value.yearId && options.length === 0 ? "Este año no tiene secciones activas." : undefined}>
        <select required className={inputClass} value={value.sectionId} disabled={!value.yearId}
          onChange={(event) => onChange({ ...value, sectionId: event.target.value })}>
          <option value="">{value.yearId ? "Selecciona una sección…" : "Primero elige el año"}</option>
          {options.map((section) => (
            <option key={section.id} value={section.id}>
              {grades.find((grade) => grade.id === section.grade_level_id)?.name ?? "Grado"} · {section.name}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}

function YearClosure({ years, schoolId, initialYearId }: { years: AcademicYear[]; schoolId: string; initialYearId: string }) {
  const queryClient = useQueryClient();
  const [yearId, setYearId] = useState(initialYearId);
  const [confirm, setConfirm] = useState(false);
  const queryKey = ["academic-years", schoolId, yearId, "closure"];
  const params = { school_id: schoolId };
  const closure = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await apiClient.get<ClosurePreview>(
      `/academic-years/${yearId}/closure`, { params, signal },
    )).data,
    enabled: Boolean(yearId),
  });
  const close = useMutation({
    mutationFn: async () => (await apiClient.post<ClosurePreview>(
      `/academic-years/${yearId}/closure`, undefined, { params },
    )).data,
    onSuccess: async (result) => {
      queryClient.setQueryData(queryKey, result);
      setConfirm(false);
      await queryClient.invalidateQueries({ queryKey: ["academic-years"] });
    },
  });

  return (
    <section className="space-y-4 rounded-2xl border border-brand-100 bg-white p-4 shadow-sm sm:p-5">
      <div>
        <h2 className="font-display text-lg font-semibold text-brand-900">Cierre de año académico</h2>
        <p className="text-sm text-brand-700">Archiva el año y bloquea nuevas matrículas. Se conservan cursos, notas e inscripciones.</p>
      </div>
      <div className="max-w-xs">
        <Field label="Año que deseas cerrar">
          <select value={yearId} className={inputClass} disabled={close.isPending}
            onChange={(event) => { setYearId(event.target.value); setConfirm(false); close.reset(); }}>
            <option value="">Selecciona un año…</option>
            {years.map((year) => <option key={year.id} value={year.id}>{year.label}</option>)}
          </select>
        </Field>
      </div>
      {closure.isLoading && <LoadingState label="Cargando resumen del año…" />}
      {closure.isError && <ErrorState error={closure.error} />}
      {close.isError && <ErrorState error={close.error} />}
      {closure.data && (
        <>
          <dl className="grid max-w-md grid-cols-2 gap-3">
            <div className="rounded-xl border border-brand-100 p-3">
              <dt className="text-xs text-brand-700">Alumnos</dt>
              <dd className="font-display text-xl font-semibold tabular-nums text-brand-900">{closure.data.students}</dd>
            </div>
            <div className="rounded-xl border border-brand-100 p-3">
              <dt className="text-xs text-brand-700">Cursos</dt>
              <dd className="font-display text-xl font-semibold tabular-nums text-brand-900">{closure.data.courses}</dd>
            </div>
          </dl>
          {closure.data.status === "archived" ? (
            <p role="status" className="inline-flex rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-700">
              {closure.data.year_label} ya está cerrado.
            </p>
          ) : (
            <div className="space-y-3 rounded-xl border border-red-200 bg-red-50/50 p-4">
              <label className="flex items-start gap-2.5 text-sm text-brand-900">
                <input type="checkbox" className="focus-ring mt-0.5 size-4 accent-red-600" checked={confirm}
                  onChange={(event) => setConfirm(event.target.checked)} />
                Confirmo el cierre de {closure.data.year_label}. Después no se podrán registrar nuevas matrículas en ese año.
              </label>
              <button type="button" disabled={!confirm || close.isPending} onClick={() => close.mutate()}
                className="focus-ring inline-flex min-h-10 items-center rounded-full bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50">
                {close.isPending ? "Cerrando…" : "Cerrar año"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
