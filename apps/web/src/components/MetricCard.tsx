import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRightIcon } from "./icons";

interface MetricCardProps {
  label: string;
  value: number | undefined;
  isLoading: boolean;
  isError: boolean;
  href?: string;
  icon?: ReactNode;
}

export function MetricCard({ label, value, isLoading, isError, href, icon }: MetricCardProps) {
  const available = !isLoading && !isError && value !== undefined;
  const linkTarget = available || icon ? href : undefined;
  const cardClass = `group h-full rounded-xl border border-brand-100 bg-white shadow-sm ${
    icon ? "flex items-center gap-3 p-3 md:grid md:grid-cols-[1fr_auto] md:gap-0 md:p-4"
      : "block p-4"
  }`;
  const content = (
    <>
      {icon && (
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700">
          {icon}
        </span>
      )}
      {icon && linkTarget && <ChevronRightIcon className="hidden size-4 text-slate-500 md:block" />}
      <span className={icon
        ? "flex-1 text-sm font-medium text-slate-700 md:order-last md:col-span-2 md:mt-1"
        : "block text-xs font-medium uppercase tracking-wide text-brand-700"}>
        {label}
      </span>
      <span className={icon ? "sm:col-span-2 md:mt-3" : "mt-1 block"} aria-live="polite">
        {isLoading ? (
          <><span className="sr-only">Cargando</span><span aria-hidden="true" className="block h-8 w-12 rounded bg-brand-100 motion-safe:animate-pulse" /></>
        ) : available ? (
          <span className="text-3xl leading-tight font-bold text-brand-900 tabular-nums">{value}</span>
        ) : (
          <span className="text-sm font-medium text-slate-600">No disponible</span>
        )}
      </span>
    </>
  );

  return linkTarget ? (
    <Link to={linkTarget} className={`${cardClass} focus-ring hover:border-brand-300 hover:shadow-md motion-safe:transition-shadow`}>
      {content}
    </Link>
  ) : <div className={cardClass}>{content}</div>;
}
