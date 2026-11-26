import { NavLink } from "react-router-dom";

export function ReportNavigation() {
  const tabClass = ({ isActive }: { isActive: boolean }) =>
    `focus-ring rounded-t-md px-3 py-2 text-sm font-medium ${
      isActive ? "border-b-2 border-brand-600 text-brand-900" : "text-brand-700 hover:bg-brand-50"
    }`;
  return (
    <nav aria-label="Reportería" className="flex flex-wrap gap-1 border-b border-brand-100">
      <NavLink to="/reporteria" end className={tabClass}>Consolidado</NavLink>
      <NavLink to="/reporteria/seguimiento" end className={tabClass}>Seguimiento temprano</NavLink>
    </nav>
  );
}
