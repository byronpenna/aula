import { NavLink } from "react-router-dom";

const TABS = [
  { to: "/reporteria", label: "Consolidado", hint: "Actividad, notas, entregas, asistencia y pagos" },
  { to: "/reporteria/graficas", label: "Gráficas", hint: "Tendencias y comparación por grupo" },
  { to: "/reporteria/seguimiento", label: "Seguimiento temprano", hint: "Alumnos con señales de alerta" },
];

// Encabezado común de Reportería: un solo <h1>, una línea que explica para qué
// sirve la sección y las pestañas como control segmentado.
export function ReportNavigation() {
  return (
    <header className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-semibold text-brand-900">Reportería</h1>
        <p className="mt-1 text-sm text-brand-700">
          Indicadores del colegio por período para detectar tendencias y alumnos que necesitan apoyo.
        </p>
      </div>
      <nav aria-label="Reportería" className="-mx-1 overflow-x-auto px-1 pb-1">
        <ul className="inline-flex min-w-max gap-1 rounded-full border border-brand-100 bg-white p-1 shadow-sm">
          {TABS.map((tab) => (
            <li key={tab.to}>
              <NavLink
                to={tab.to}
                end
                title={tab.hint}
                className={({ isActive }) =>
                  `focus-ring inline-flex min-h-10 items-center rounded-full px-4 text-sm font-medium motion-safe:transition-colors ${
                    isActive ? "bg-brand-800 text-white shadow-sm" : "text-brand-700 hover:bg-brand-50 hover:text-brand-900"
                  }`}
              >
                {tab.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
