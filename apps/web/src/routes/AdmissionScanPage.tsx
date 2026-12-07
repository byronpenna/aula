import { useRef, useState, type DragEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { Step, linkBtn, primaryBtn, secondaryBtn } from "../components/csvImportUi";
import {
  MAX_PAGES,
  mergeResults,
  preparePage,
  readPage,
  type OcrPageResult,
  type PreparedPage,
} from "../lib/admissionOcr";

type PageState =
  | { status: "ready" }
  | { status: "reading" }
  | { status: "done"; result: OcrPageResult }
  | { status: "error"; message: string };

interface Item {
  id: number;
  page: PreparedPage;
  state: PageState;
}

let nextId = 1;

/** Escanear una ficha de matrícula en papel: se suben las fotos de sus páginas,
 * Claude las lee y se abre "Nueva matrícula" con los datos para revisarlos. */
export function AdmissionScanPage() {
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [fileError, setFileError] = useState("");
  const [dragging, setDragging] = useState(false);
  const reading = items.some((item) => item.state.status === "reading");
  const done = items.filter((item) => item.state.status === "done");
  const failed = items.filter((item) => item.state.status === "error");
  const finished = items.length > 0 && !reading && done.length + failed.length === items.length;

  async function addFiles(files: FileList | File[] | null) {
    setFileError("");
    const images = [...(files ?? [])].filter((file) => file.type.startsWith("image/") || /\.(heic|heif)$/i.test(file.name));
    if (files && images.length < [...files].length) setFileError("Solo se aceptan fotos o escaneos (JPG, PNG).");
    const room = MAX_PAGES - items.length;
    if (images.length > room) setFileError(`Una ficha tiene a lo sumo ${MAX_PAGES} páginas.`);
    for (const file of images.slice(0, Math.max(room, 0))) {
      try {
        const page = await preparePage(file);
        setItems((current) => [...current, { id: nextId++, page, state: { status: "ready" } }]);
      } catch (error) {
        setFileError(error instanceof Error ? error.message : "No se pudo abrir la imagen.");
      }
    }
  }

  function update(id: number, state: PageState) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, state } : item)));
  }

  function move(index: number, delta: number) {
    setItems((current) => {
      const next = [...current];
      const [item] = next.splice(index, 1);
      next.splice(index + delta, 0, item);
      return next;
    });
  }

  async function readOne(item: Item) {
    update(item.id, { status: "reading" });
    try {
      update(item.id, { status: "done", result: await readPage(item.page) });
    } catch (error) {
      update(item.id, {
        status: "error",
        message: error instanceof Error ? error.message : "No se pudo leer la página.",
      });
    }
  }

  function readAll() {
    // Una solicitud por página, en paralelo.
    items.filter((item) => item.state.status !== "done").forEach(readOne);
  }

  function openForm() {
    const ok = items.filter((item): item is Item & { state: { status: "done"; result: OcrPageResult } } =>
      item.state.status === "done");
    const scan = mergeResults(items.map((item) => item.page), ok.map((item) => item.state.result));
    navigate("/admin/matricula/nueva", { state: { scan } });
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    void addFiles(event.dataTransfer.files);
  }

  const notForm = done.filter((item) => item.state.status === "done" && !item.state.result.is_admission_form);

  return (
    <div className="space-y-5">
      <Breadcrumbs items={[
        { label: "Administración", to: "/admin" },
        { label: "Matrícula", to: "/admin/matricula" },
        { label: "Escanear ficha" },
      ]} />
      <header>
        <h1 className="font-display text-2xl font-bold">Escanear ficha de matrícula</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-700">
          Suba las fotos de una ficha llenada a mano. El sistema lee la letra y las casillas marcadas y abre el
          formulario de nueva matrícula con los datos, para que los revise contra la imagen antes de guardar.
          Nada se guarda hasta que usted confirme.
        </p>
      </header>

      <Step number={1} title="Fotos de la ficha"
        description="Una foto por página (la ficha tiene 2). Tome la página completa, de frente y con buena luz.">
        <div
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`rounded-xl border-2 border-dashed p-6 text-center ${
            dragging ? "border-brand-500 bg-brand-50" : "border-brand-200 bg-brand-50/40"}`}
        >
          <p className="text-sm text-brand-900">Arrastre aquí las fotos o</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button type="button" className={primaryBtn} disabled={reading || items.length >= MAX_PAGES}
              onClick={() => input.current?.click()}>
              Elegir fotos
            </button>
          </div>
          <input ref={input} type="file" accept="image/*" multiple className="sr-only" tabIndex={-1}
            aria-label="Fotos de la ficha"
            onChange={(event) => { void addFiles(event.target.files); event.target.value = ""; }} />
          <p className="mt-3 text-xs text-brand-700">En el teléfono, «Elegir fotos» permite usar la cámara.</p>
        </div>
        {fileError && <p role="alert" className="mt-3 text-sm font-medium text-red-700">{fileError}</p>}

        {items.length > 0 && (
          <ol className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {items.map((item, index) => (
              <li key={item.id} className="overflow-hidden rounded-xl border border-brand-100 bg-white">
                <img src={item.page.dataUrl} alt={`Página ${index + 1}`}
                  className="aspect-[3/4] w-full bg-slate-100 object-contain" />
                <div className="space-y-2 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-brand-900">Página {index + 1}</p>
                    <PageStatus state={item.state} />
                  </div>
                  <p className="truncate text-xs text-slate-500" title={item.page.name}>{item.page.name}</p>
                  {item.state.status === "error" && (
                    <p className="text-xs text-red-700">{item.state.message}</p>
                  )}
                  {item.state.status === "done" && !item.state.result.is_admission_form && (
                    <p className="text-xs text-amber-800">No parece una página de la ficha de matrícula.</p>
                  )}
                  <div className="flex flex-wrap gap-1">
                    <button type="button" className={linkBtn} disabled={reading || index === 0}
                      onClick={() => move(index, -1)} aria-label={`Mover página ${index + 1} antes`}>← Antes</button>
                    <button type="button" className={linkBtn} disabled={reading || index === items.length - 1}
                      onClick={() => move(index, 1)} aria-label={`Mover página ${index + 1} después`}>Después →</button>
                    {item.state.status === "error" && (
                      <button type="button" className={linkBtn} onClick={() => readOne(item)}>Reintentar</button>
                    )}
                    <button type="button" className={`${linkBtn} text-red-700`} disabled={reading}
                      onClick={() => setItems((current) => current.filter((other) => other.id !== item.id))}>
                      Quitar
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Step>

      <Step number={2} title="Leer y revisar" muted={items.length === 0}
        description="La lectura tarda unos segundos por página. Revise siempre los datos: la letra manuscrita puede leerse mal.">
        <div className="flex flex-wrap items-center gap-3">
          {!finished && (
            <button type="button" className={primaryBtn} disabled={items.length === 0 || reading} onClick={readAll}>
              {reading ? "Leyendo…" : `Leer ${items.length === 1 ? "1 página" : `${items.length} páginas`}`}
            </button>
          )}
          {finished && done.length > 0 && (
            <button type="button" className={primaryBtn} onClick={openForm}>
              Abrir formulario con los datos
            </button>
          )}
          {finished && failed.length > 0 && (
            <button type="button" className={secondaryBtn} onClick={readAll}>Reintentar las que fallaron</button>
          )}
          <button type="button" className={secondaryBtn} onClick={() => navigate("/admin/matricula/nueva")}>
            Llenar a mano
          </button>
        </div>
        {reading && (
          <p role="status" className="mt-3 text-sm text-brand-700">
            Leyendo {items.filter((item) => item.state.status === "reading").length} página(s)…
          </p>
        )}
        {finished && done.length > 0 && (
          <p role="status" className="mt-3 text-sm text-brand-800">
            Se leyeron {done.reduce((total, item) => total + (item.state.status === "done" ? item.state.result.fields_read : 0), 0)} datos
            {failed.length > 0 && `; ${failed.length} página(s) no se pudieron leer y esos datos quedarán vacíos`}.
            {notForm.length > 0 && " Hay páginas que no parecen de la ficha: revíselas."}
          </p>
        )}
      </Step>
    </div>
  );
}

function PageStatus({ state }: { state: PageState }) {
  const [label, classes] = {
    ready: ["Por leer", "bg-slate-100 text-slate-700"],
    reading: ["Leyendo…", "bg-brand-100 text-brand-800"],
    done: [state.status === "done" ? `${state.result.fields_read} datos` : "", "bg-emerald-100 text-emerald-800"],
    error: ["Error", "bg-red-100 text-red-800"],
  }[state.status];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${classes}`}>{label}</span>;
}
