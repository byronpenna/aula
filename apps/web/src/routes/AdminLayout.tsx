import { useRef, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { AdminIcon, type AdminIconName } from "../components/AdminIcon";
import { ChevronDownIcon, ChevronRightIcon } from "../components/icons";
import { useSchoolPermissions } from "../lib/useSchoolPermissions";

interface AdminNavItem {
  to: string;
  label: string;
  icon: AdminIconName;
  permission: string;
}

const sections: { title?: string; items: AdminNavItem[] }[] = [
  {
    items: [{ to: "/admin", label: "Resumen", icon: "dashboard", permission: "academics:manage" }],
  },
  {
    title: "Gestión escolar",
    items: [
      { to: "/admin/academics", label: "Academia", icon: "academics", permission: "academics:manage" },
      { to: "/admin/matricula", label: "Matrícula", icon: "enrollment", permission: "admissions:manage" },
      { to: "/admin/students", label: "Alumnos", icon: "student", permission: "enrollment:manage" },
      { to: "/admin/guardians", label: "Tutores", icon: "guardians", permission: "guardian_link:manage" },
      { to: "/admin/conduct", label: "Conducta", icon: "conduct", permission: "conduct:manage" },
      { to: "/admin/books", label: "Libros y compras", icon: "book", permission: "books:manage" },
    ],
  },
  {
    title: "Accesos",
    items: [
      { to: "/admin/users", label: "Usuarios", icon: "users", permission: "users:manage" },
      { to: "/admin/roles", label: "Roles y permisos", icon: "shield", permission: "users:manage" },
    ],
  },
  {
    title: "Finanzas",
    items: [
      { to: "/admin/billing", label: "Planes de pago", icon: "wallet", permission: "billing:manage" },
      { to: "/admin/payment-gateways", label: "Pasarelas de pago", icon: "wallet", permission: "books:manage" },
      { to: "/admin/accounting", label: "Contabilidad", icon: "accounting", permission: "billing:manage" },
    ],
  },
];

export function AdminLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const { data: permissions } = useSchoolPermissions();
  const visibleSections = sections.map((section) => ({
    ...section,
    items: section.items.filter((item) => permissions?.permissions.includes(item.permission)),
  })).filter((section) => section.items.length > 0);

  function closeMenu() {
    if (mobileOpen) {
      setMobileOpen(false);
      menuButton.current?.focus();
    }
  }

  return (
    <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:gap-6">
      {visibleSections.length > 0 && (
        <aside
          className="w-full shrink-0 rounded-xl border border-brand-100 bg-white shadow-sm shadow-brand-900/5 xl:w-58 print:hidden"
          onKeyDown={(event) => {
            if (event.key === "Escape") closeMenu();
          }}
        >
          <button
            type="button"
            ref={menuButton}
            onClick={() => setMobileOpen((open) => !open)}
            className="focus-ring flex min-h-11 w-full items-center gap-2.5 rounded-xl px-4 py-2.5 text-left text-sm font-semibold text-brand-900 hover:bg-brand-50 xl:hidden"
            aria-expanded={mobileOpen}
            aria-controls="admin-sidebar"
          >
            <AdminIcon name="menu" className="size-5 text-brand-700" />
            Menú de administración
            <ChevronDownIcon className={`ml-auto size-4 text-brand-700 ${mobileOpen ? "rotate-180" : ""}`} />
          </button>

          <nav
            id="admin-sidebar"
            aria-label="Administración"
            className={`${mobileOpen ? "block" : "hidden"} divide-y divide-slate-100 border-t border-brand-100 px-3 xl:block xl:border-t-0`}
          >
            {visibleSections.map((section) => (
              <div key={section.title ?? "resumen"} className="py-3">
                {section.title && (
                  <p className="mb-1.5 px-3 text-xs font-semibold tracking-wide text-slate-600">
                    {section.title}
                  </p>
                )}
                <ul aria-label={section.title} className="space-y-0.5">
                  {section.items.map((item) => (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.to === "/admin"}
                        onClick={closeMenu}
                        className={({ isActive }) =>
                          `focus-ring group flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors motion-reduce:transition-none ${
                            isActive ? "bg-brand-600 font-semibold text-white" : "font-medium text-brand-900 hover:bg-brand-50"
                          }`
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <AdminIcon name={item.icon} className={`size-[18px] shrink-0 ${isActive ? "" : "text-slate-500 group-hover:text-brand-700"}`} />
                            {item.label}
                            {isActive && <ChevronRightIcon className="ml-auto size-3.5 shrink-0" />}
                          </>
                        )}
                      </NavLink>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </aside>
      )}

      <div className="admin-content min-w-0 flex-1">
        <Outlet />
      </div>
    </div>
  );
}
