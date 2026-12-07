import { useState } from "react";
import type { PreparedPage } from "../lib/admissionOcr";

/** Las fotos de la ficha junto al formulario, para comparar dato por dato. En
 * pantallas anchas queda fija al costado mientras se recorre el formulario. */
export function ScannedPagesPanel({ pages }: { pages: PreparedPage[] }) {
  const [current, setCurrent] = useState(0);
  const [zoom, setZoom] = useState(false);
  const page = pages[current];
  if (!page) return null;

  return (
    <aside aria-label="Ficha escaneada"
      className="rounded-2xl border border-brand-100 bg-white p-3 shadow-sm xl:sticky xl:top-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-base font-semibold text-brand-900">Ficha escaneada</h2>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Página">
          {pages.map((_, index) => (
            <button key={index} type="button" aria-pressed={index === current}
              onClick={() => setCurrent(index)}
              className={`focus-ring min-h-9 rounded-full px-3 text-xs font-semibold ${
                index === current ? "bg-brand-800 text-white" : "border border-brand-200 text-brand-800 hover:bg-brand-50"}`}>
              Pág. {index + 1}
            </button>
          ))}
          <button type="button" aria-pressed={zoom} onClick={() => setZoom((value) => !value)}
            className="focus-ring min-h-9 rounded-full border border-brand-200 px-3 text-xs font-semibold text-brand-800 hover:bg-brand-50">
            {zoom ? "Ajustar" : "Ampliar"}
          </button>
        </div>
      </div>
      <div className={`mt-3 overflow-auto rounded-lg bg-slate-100 ${zoom ? "max-h-[80vh]" : "max-h-[75vh]"}`}>
        <img src={page.dataUrl} alt={`Página ${current + 1} de la ficha escaneada`}
          className={zoom ? "w-[200%] max-w-none" : "w-full"} />
      </div>
      <p className="mt-2 truncate text-xs text-slate-500" title={page.name}>{page.name}</p>
    </aside>
  );
}
