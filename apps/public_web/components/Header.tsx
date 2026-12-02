import Image from "next/image";
import Link from "next/link";
import { AULA_VIRTUAL_URL, SCHOOL_SHORT_NAME } from "@/lib/config";
import { MenuIcon } from "./icons";

const NAV_LINKS = [
  { href: "/#programas", label: "Programas" },
  { href: "/oferta-academica", label: "Oferta académica" },
  { href: "/#comunidad", label: "Comunidad" },
  { href: "/noticias", label: "Noticias" },
  { href: "/#contacto", label: "Contacto" },
];

export function Header() {
  return (
    <header className="sticky top-0 z-50 border-b border-brand-100 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3">
        <Link href="/" className="focus-ring flex items-center gap-2.5 rounded-md">
          <Image
            src="/img/logo.webp"
            alt={SCHOOL_SHORT_NAME}
            width={44}
            height={44}
            className="h-11 w-11 rounded-full object-cover shadow-sm"
            priority
          />
          <span className="font-display hidden text-lg font-bold text-brand-900 sm:inline">{SCHOOL_SHORT_NAME}</span>
        </Link>

        <nav aria-label="Menú principal" className="hidden items-center gap-5 lg:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="focus-ring rounded text-sm font-medium text-brand-700 transition-colors hover:text-brand-900"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <a
            href={AULA_VIRTUAL_URL}
            className="focus-ring inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-brand-800 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-900"
          >
            Aula Virtual
          </a>

          {/* Menú del celular: <details> funciona sin JavaScript en el export estático. */}
          <details className="mobile-menu relative lg:hidden">
            <summary
              aria-label="Abrir menú"
              className="focus-ring flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-brand-900 hover:bg-brand-50"
            >
              <MenuIcon className="h-6 w-6" />
            </summary>
            <nav
              aria-label="Menú principal"
              className="absolute right-0 top-full mt-3 w-64 rounded-2xl bg-white p-2 shadow-xl ring-1 ring-brand-100"
            >
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className="focus-ring block rounded-xl px-4 py-3 text-base font-medium text-brand-900 hover:bg-brand-50"
                >
                  {link.label}
                </a>
              ))}
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
