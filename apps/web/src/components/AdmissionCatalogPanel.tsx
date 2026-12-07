import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ErrorState, LoadingState } from "./States";
import { useAuth } from "../context/AuthContext";
import { admissionsApi, type CatalogProgram, type CatalogTrack } from "../lib/admissions";
import { catalogKey, useAdmissionCatalog } from "../lib/useAdmissionCatalog";

// Administración > Matrícula > Bachilleratos: los tipos de bachillerato que el
// colegio ofrece en la solicitud de matrícula y, dentro de cada uno, sus
// diplomados o especialidades. Nada se borra: se desactiva, para que las fichas
// que ya lo eligieron sigan mostrando su nombre.


const inputClass =
  "focus-ring block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm";
const primaryButton =
  "focus-ring min-h-11 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60";

function byOrder<T extends { sort_order?: number; name: string }>(items: T[]) {
  return [...items].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name));
}

/** Nuevo orden (10, 20, 30…) tras mover un elemento; solo devuelve los que cambian. */
function reorder<T extends { id?: string; sort_order?: number; name: string }>(
  items: T[],
  index: number,
  direction: -1 | 1,
): { id: string; sort_order: number }[] {
  const list = byOrder(items);
  const target = index + direction;
  if (target < 0 || target >= list.length) return [];
  [list[index], list[target]] = [list[target], list[index]];
  return list
    .map((item, i) => ({ id: item.id!, sort_order: (i + 1) * 10, before: item.sort_order }))
    .filter((item) => item.sort_order !== item.before)
    .map(({ id, sort_order }) => ({ id, sort_order }));
}

export function AdmissionCatalogPanel() {
  const { activeSchoolId } = useAuth();
  const client = useQueryClient();
  const catalog = useAdmissionCatalog();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  // Todas las escrituras devuelven el catálogo completo actualizado.
  async function run(action: () => Promise<CatalogTrack[] | undefined>) {
    setError(null);
    setBusy(true);
    try {
      const updated = await action();
      if (updated) client.setQueryData(catalogKey(activeSchoolId), updated);
      return true;
    } catch (err) {
      setError(err);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function moveTrack(index: number, direction: -1 | 1) {
    const changes = reorder(catalog.data ?? [], index, direction);
    await run(async () => {
      let updated: CatalogTrack[] | undefined;
      for (const change of changes) {
        updated = await admissionsApi.updateTrack(change.id, { sort_order: change.sort_order });
      }
      return updated;
    });
  }

  async function moveProgram(track: CatalogTrack, index: number, direction: -1 | 1) {
    const changes = reorder(track.programs, index, direction);
    await run(async () => {
      let updated: CatalogTrack[] | undefined;
      for (const change of changes) {
        updated = await admissionsApi.updateProgram(change.id, { sort_order: change.sort_order });
      }
      return updated;
    });
  }

  if (catalog.isLoading) return <LoadingState />;
  if (catalog.error) return <ErrorState error={catalog.error} />;
  const tracks = byOrder(catalog.data ?? []);

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-700">
        Estos son los bachilleratos que las familias ven en la solicitud de matrícula, en este orden. Los que
        tienen diplomados o especialidades piden elegir uno. Lo desactivado deja de ofrecerse, pero las fichas
        que ya lo eligieron lo conservan.
      </p>

      {error != null && <ErrorState error={error} />}

      <ol className="space-y-4">
        {tracks.map((track, index) => (
          <li key={track.id}>
            <TrackCard
              track={track}
              busy={busy}
              isFirst={index === 0}
              isLast={index === tracks.length - 1}
              onMove={(direction) => moveTrack(index, direction)}
              onUpdate={(changes) => run(() => admissionsApi.updateTrack(track.id!, changes))}
              onAddProgram={(name) => run(() => admissionsApi.createProgram(track.id!, name))}
              onUpdateProgram={(program, changes) => run(() => admissionsApi.updateProgram(program.id!, changes))}
              onMoveProgram={(programIndex, direction) => moveProgram(track, programIndex, direction)}
            />
          </li>
        ))}
      </ol>

      <NewTrackForm busy={busy} onCreate={(name, optionLabel) => run(() => admissionsApi.createTrack(name, optionLabel))} />
    </div>
  );
}

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${
      active ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-slate-100 text-slate-700 ring-slate-200"}`}>
      {active ? "Se ofrece" : "Desactivado"}
    </span>
  );
}

function MoveButtons({ label, busy, isFirst, isLast, onMove }: {
  label: string;
  busy: boolean;
  isFirst: boolean;
  isLast: boolean;
  onMove: (direction: -1 | 1) => void;
}) {
  return (
    <span className="inline-flex gap-1">
      <button type="button" className="admin-row-action" disabled={busy || isFirst}
        aria-label={`Subir ${label}`} title="Subir" onClick={() => onMove(-1)}>↑</button>
      <button type="button" className="admin-row-action" disabled={busy || isLast}
        aria-label={`Bajar ${label}`} title="Bajar" onClick={() => onMove(1)}>↓</button>
    </span>
  );
}

function TrackCard({ track, busy, isFirst, isLast, onMove, onUpdate, onAddProgram, onUpdateProgram, onMoveProgram }: {
  track: CatalogTrack;
  busy: boolean;
  isFirst: boolean;
  isLast: boolean;
  onMove: (direction: -1 | 1) => void;
  onUpdate: (changes: Parameters<typeof admissionsApi.updateTrack>[1]) => Promise<boolean>;
  onAddProgram: (name: string) => Promise<boolean>;
  onUpdateProgram: (program: CatalogProgram, changes: { name?: string; active?: boolean }) => Promise<boolean>;
  onMoveProgram: (index: number, direction: -1 | 1) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(track.name);
  const [optionLabel, setOptionLabel] = useState(track.option_label ?? "");
  const [newProgram, setNewProgram] = useState("");
  const active = track.active !== false;
  const programs = byOrder(track.programs);
  const activePrograms = programs.filter((program) => program.active !== false).length;

  async function save(event: FormEvent) {
    event.preventDefault();
    const label = optionLabel.trim();
    const ok = await onUpdate({
      name: name.trim(),
      ...(label ? { option_label: label } : { clear_option_label: true }),
    });
    if (ok) setEditing(false);
  }

  async function addProgram(event: FormEvent) {
    event.preventDefault();
    if (!newProgram.trim()) return;
    if (await onAddProgram(newProgram.trim())) setNewProgram("");
  }

  return (
    <section className={`rounded-2xl border bg-white p-4 sm:p-5 ${active ? "border-brand-100" : "border-slate-200 opacity-80"}`}>
      {editing ? (
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end">
          <label className="text-sm font-medium text-slate-800">
            Nombre del bachillerato
            <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={120}
              className={`${inputClass} mt-1`} />
          </label>
          <label className="text-sm font-medium text-slate-800">
            Las opciones se llaman
            <input value={optionLabel} onChange={(event) => setOptionLabel(event.target.value)} maxLength={40}
              placeholder="Vacío: sin opciones" className={`${inputClass} mt-1`} />
          </label>
          <div className="flex gap-2">
            <button type="button" className="admin-row-action" onClick={() => {
              setEditing(false);
              setName(track.name);
              setOptionLabel(track.option_label ?? "");
            }}>Cancelar</button>
            <button type="submit" disabled={busy || !name.trim()} className={primaryButton}>Guardar</button>
          </div>
          {!optionLabel.trim() && track.option_label && programs.length > 0 && (
            <p className="text-xs text-amber-800 sm:col-span-3">
              Sin nombre para las opciones, este bachillerato se elegirá solo y sus opciones dejarán de mostrarse.
            </p>
          )}
        </form>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-display text-lg font-semibold text-brand-900">{track.name}</h3>
            <p className="text-sm text-slate-600">
              {track.option_label
                ? `Opciones: ${track.option_label} · ${activePrograms} de ${programs.length} activas`
                : "Se elige solo, sin opciones adicionales"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge active={active} />
            <MoveButtons label={track.name} busy={busy} isFirst={isFirst} isLast={isLast} onMove={onMove} />
            <button type="button" className="admin-row-action" disabled={busy} onClick={() => setEditing(true)}>
              Editar
            </button>
            <button type="button" className={`admin-row-action ${active ? "text-red-700" : ""}`} disabled={busy}
              onClick={() => onUpdate({ active: !active })}>
              {active ? "Desactivar" : "Activar"}
            </button>
          </div>
        </div>
      )}

      {track.option_label && active && activePrograms === 0 && (
        <p className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
          No tiene opciones activas, así que no aparece en la solicitud. Agregue o active al menos una.
        </p>
      )}

      {track.option_label && (
        <div className="mt-4">
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100">
            {programs.map((program, index) => (
              <ProgramRow key={program.id} program={program} busy={busy}
                isFirst={index === 0} isLast={index === programs.length - 1}
                onMove={(direction) => onMoveProgram(index, direction)}
                onUpdate={(changes) => onUpdateProgram(program, changes)} />
            ))}
          </ul>
          <form onSubmit={addProgram} className="mt-3 flex flex-wrap items-end gap-2">
            <label className="min-w-56 flex-1 text-sm font-medium text-slate-800">
              Agregar opción ({track.option_label})
              <input value={newProgram} onChange={(event) => setNewProgram(event.target.value)} maxLength={120}
                placeholder="Nombre" className={`${inputClass} mt-1`} />
            </label>
            <button type="submit" disabled={busy || !newProgram.trim()} className={primaryButton}>Agregar</button>
          </form>
        </div>
      )}
    </section>
  );
}

function ProgramRow({ program, busy, isFirst, isLast, onMove, onUpdate }: {
  program: CatalogProgram;
  busy: boolean;
  isFirst: boolean;
  isLast: boolean;
  onMove: (direction: -1 | 1) => void;
  onUpdate: (changes: { name?: string; active?: boolean }) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(program.name);
  const active = program.active !== false;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (await onUpdate({ name: name.trim() })) setEditing(false);
  }

  return (
    <li className="flex flex-wrap items-center gap-2 px-3 py-2">
      {editing ? (
        <form onSubmit={save} className="flex w-full flex-wrap items-center gap-2">
          <label className="min-w-56 flex-1">
            <span className="sr-only">Nombre</span>
            <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={120}
              className={inputClass} />
          </label>
          <button type="button" className="admin-row-action"
            onClick={() => { setEditing(false); setName(program.name); }}>Cancelar</button>
          <button type="submit" disabled={busy || !name.trim()} className={primaryButton}>Guardar</button>
        </form>
      ) : (
        <>
          <span className={`flex-1 text-sm ${active ? "text-slate-800" : "text-slate-500 line-through"}`}>{program.name}</span>
          {!active && <StatusBadge active={false} />}
          <MoveButtons label={program.name} busy={busy} isFirst={isFirst} isLast={isLast} onMove={onMove} />
          <button type="button" className="admin-row-action" disabled={busy} onClick={() => setEditing(true)}>
            Editar
          </button>
          <button type="button" className={`admin-row-action ${active ? "text-red-700" : ""}`} disabled={busy}
            onClick={() => onUpdate({ active: !active })}>
            {active ? "Desactivar" : "Activar"}
          </button>
        </>
      )}
    </li>
  );
}

function NewTrackForm({ busy, onCreate }: {
  busy: boolean;
  onCreate: (name: string, optionLabel: string | null) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [optionLabel, setOptionLabel] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    if (await onCreate(name.trim(), optionLabel.trim() || null)) {
      setName("");
      setOptionLabel("");
    }
  }

  return (
    <form onSubmit={submit}
      className="grid gap-3 rounded-2xl border border-dashed border-brand-200 bg-white p-4 sm:grid-cols-[1fr_14rem_auto] sm:items-end sm:p-5">
      <h3 className="font-display text-base font-semibold text-brand-900 sm:col-span-3">Agregar tipo de bachillerato</h3>
      <label className="text-sm font-medium text-slate-800">
        Nombre
        <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={120}
          placeholder="Ej.: Bachillerato en Artes" className={`${inputClass} mt-1`} />
      </label>
      <label className="text-sm font-medium text-slate-800">
        Sus opciones se llaman (opcional)
        <input value={optionLabel} onChange={(event) => setOptionLabel(event.target.value)} maxLength={40}
          placeholder="Ej.: Diplomado, Especialidad" className={`${inputClass} mt-1`} />
      </label>
      <button type="submit" disabled={busy || !name.trim()} className={primaryButton}>Agregar</button>
      <p className="text-xs text-slate-600 sm:col-span-3">
        Deje vacío el segundo campo si este bachillerato se elige solo, como el Bachillerato General.
      </p>
    </form>
  );
}
