import { useState } from "react";

// Botón genérico para copiar un valor sensible mostrado una sola vez (ej.
// contraseña temporal recién generada) sin depender de que el usuario lo
// seleccione a mano. `navigator.clipboard` requiere contexto seguro
// (https o localhost); si falla (navegador viejo, permiso denegado), se
// queda en silencio en vez de romper el flujo de creación.
export function CopyButton({ value, label = "Copiar" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="focus-ring rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-slate-100"
    >
      {copied ? "¡Copiado!" : label}
    </button>
  );
}
