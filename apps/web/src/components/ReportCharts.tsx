import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

// Gráficas de Reportería, en SVG/HTML propio (sin librería). Siguen la guía de
// visualización del proyecto: marcas finas (líneas 2px, barras <= 24px con punta
// redondeada de 4px), grilla en línea fina sólida, leyenda siempre que hay 2+
// series, texto en tintas de texto (nunca del color de la serie), tooltip por
// hover y teclado, y una vista de tabla en cada gráfica para que ningún valor
// dependa de pasar el mouse.

import { SERIES_COLORS } from "../lib/chartColors";

const GRID = "#e2e8f0";
const AXIS_TEXT = "#475569";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    setWidth(el.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

// --------------------------------------------------------------------- tarjeta

export function ChartCard({
  title,
  subtitle,
  actions,
  table,
  dimmed = false,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  table: ReactNode;
  dimmed?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const [showTable, setShowTable] = useState(false);
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="min-w-0 rounded-2xl border border-brand-100 bg-white p-4 shadow-sm sm:p-5"
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`${id}-title`} className="font-display text-base font-semibold text-brand-900">
            {title}
          </h3>
          {subtitle && <p className="mt-0.5 text-sm text-brand-700">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <button
            type="button"
            aria-pressed={showTable}
            onClick={() => setShowTable((value) => !value)}
            className="focus-ring inline-flex min-h-9 items-center rounded-full border border-brand-200 bg-white px-3 text-xs font-medium text-brand-800 hover:bg-brand-50"
          >
            {showTable ? "Ver gráfica" : "Ver tabla"}
          </button>
        </div>
      </div>
      <div className={`motion-safe:transition-opacity ${dimmed ? "opacity-50" : ""}`}>
        {showTable ? <div className="overflow-x-auto">{table}</div> : children}
      </div>
    </section>
  );
}

export function DataTable({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: string[];
  rows: (string | number)[][];
}) {
  return (
    <table className="w-full text-left text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead className="bg-brand-50 text-xs font-semibold text-brand-900">
        <tr>
          {columns.map((column, index) => (
            <th key={column} scope="col" className={`px-3 py-2 ${index > 0 ? "text-right" : ""}`}>
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-brand-50">
        {rows.map((row) => (
          <tr key={String(row[0])}>
            {row.map((cell, index) =>
              index === 0 ? (
                <th key={index} scope="row" className="px-3 py-2 font-medium text-brand-900">
                  {cell}
                </th>
              ) : (
                <td key={index} className="px-3 py-2 text-right tabular-nums text-brand-800">
                  {cell}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Legend({ items, shape = "rect" }: { items: { label: string; color: string }[]; shape?: "rect" | "line" }) {
  return (
    <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-brand-800">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={shape === "line" ? "h-0.5 w-4 rounded-full" : "size-2.5 rounded-sm"}
            style={{ backgroundColor: item.color }}
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  // Se voltea hacia la izquierda cerca del borde derecho para no salirse.
  const flip = x > width - 260;
  return (
    <div
      role="presentation"
      className="pointer-events-none absolute z-10 w-max max-w-64 rounded-lg border border-brand-100 bg-white px-3 py-2 text-xs shadow-lg"
      style={{ left: flip ? undefined : x + 12, right: flip ? width - x + 12 : undefined, top: y }}
    >
      {children}
    </div>
  );
}

// --------------------------------------------------------------------- series temporales

export interface TimePoint {
  label: string;
  detail: string;
}

function useIndexNavigation(count: number) {
  const [active, setActive] = useState<number | null>(null);
  function onKeyDown(event: KeyboardEvent) {
    if (!count) return;
    const current = active ?? -1;
    const next =
      event.key === "ArrowRight" ? Math.min(count - 1, current + 1)
      : event.key === "ArrowLeft" ? Math.max(0, current <= 0 ? 0 : current - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? count - 1
      : event.key === "Escape" ? null
      : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  }
  return { active, setActive, onKeyDown };
}

const MARGIN = { top: 12, right: 16, bottom: 28, left: 44 };

function xPositions(count: number, innerWidth: number) {
  const step = innerWidth / Math.max(count, 1);
  return Array.from({ length: count }, (_, i) => MARGIN.left + step * (i + 0.5));
}

function tickEvery(count: number, innerWidth: number) {
  return Math.max(1, Math.ceil(count / Math.max(1, Math.floor(innerWidth / 64))));
}

export function LineChart({
  points,
  series,
  format,
  height = 240,
  ariaLabel,
}: {
  points: TimePoint[];
  series: { name: string; color: string; values: (number | null)[] }[];
  format: (value: number) => string;
  height?: number;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const nav = useIndexNavigation(points.length);
  const endLabelSpace = 112;
  const innerWidth = Math.max(0, width - MARGIN.left - MARGIN.right - endLabelSpace);
  const innerHeight = height - MARGIN.top - MARGIN.bottom;
  const xs = xPositions(points.length, innerWidth);
  const y = (value: number) => MARGIN.top + innerHeight * (1 - value / 100);
  const ticks = [0, 25, 50, 75, 100];
  const every = tickEvery(points.length, innerWidth);

  function nearest(clientX: number, rect: DOMRect) {
    const x = clientX - rect.left;
    let best = 0;
    xs.forEach((value, i) => {
      if (Math.abs(value - x) < Math.abs(xs[best] - x)) best = i;
    });
    return best;
  }

  const active = nav.active;
  return (
    <div>
      <Legend items={series.map((s) => ({ label: s.name, color: s.color }))} shape="line" />
      <div ref={ref} className="relative">
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={ariaLabel}
            tabIndex={0}
            className="focus-ring block rounded-lg"
            onKeyDown={nav.onKeyDown}
            onBlur={() => nav.setActive(null)}
            onPointerMove={(event) => nav.setActive(nearest(event.clientX, event.currentTarget.getBoundingClientRect()))}
            onPointerLeave={() => nav.setActive(null)}
          >
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={MARGIN.left} x2={MARGIN.left + innerWidth} y1={y(tick)} y2={y(tick)} stroke={GRID} strokeWidth={1} />
                <text x={MARGIN.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" fontSize={11} fill={AXIS_TEXT}>
                  {tick}%
                </text>
              </g>
            ))}
            {points.map((point, i) =>
              i % every === 0 ? (
                <text key={point.label} x={xs[i]} y={height - 8} textAnchor="middle" fontSize={11} fill={AXIS_TEXT}>
                  {point.label}
                </text>
              ) : null,
            )}
            {active !== null && (
              <line x1={xs[active]} x2={xs[active]} y1={MARGIN.top} y2={MARGIN.top + innerHeight} stroke="#94a3b8" strokeWidth={1} />
            )}
            {series.map((s) => {
              // Los intervalos sin datos cortan la línea en vez de inventar un cero.
              const segments: string[] = [];
              let current = "";
              s.values.forEach((value, i) => {
                if (value === null) {
                  if (current) segments.push(current);
                  current = "";
                } else {
                  current += `${current ? "L" : "M"}${xs[i]},${y(value)}`;
                }
              });
              if (current) segments.push(current);
              const lastIndex = s.values.map((v) => v !== null).lastIndexOf(true);
              return (
                <g key={s.name}>
                  {segments.map((d) => (
                    <path key={d} d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  ))}
                  {s.values.map((value, i) =>
                    value !== null && (i === active || i === lastIndex || segments.every((d) => !d.includes("L"))) ? (
                      <circle key={i} cx={xs[i]} cy={y(value)} r={4} fill={s.color} stroke="#fff" strokeWidth={2} />
                    ) : null,
                  )}
                </g>
              );
            })}
            {(() => {
              // Etiqueta directa al final de cada línea; si chocan, se separan lo justo.
              const ends = series
                .map((s) => {
                  const i = s.values.map((v) => v !== null).lastIndexOf(true);
                  return i < 0 ? null : { name: s.name, value: s.values[i] as number, x: xs[i], y: y(s.values[i] as number) };
                })
                .filter((e): e is NonNullable<typeof e> => e !== null)
                .sort((a, b) => a.y - b.y);
              for (let i = 1; i < ends.length; i++) {
                if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
              }
              return ends.map((end) => (
                <text key={end.name} x={end.x + 10} y={end.y} dy="0.32em" fontSize={11} fill={AXIS_TEXT}>
                  <tspan fontWeight={600} fill="#172554">{format(end.value)}</tspan> {end.name.split(" ")[0]}
                </text>
              ));
            })()}
          </svg>
        )}
        {active !== null && width > 0 && (
          <Tooltip x={xs[active]} y={MARGIN.top} width={width}>
            <p className="mb-1 font-semibold text-brand-900">{points[active].detail}</p>
            {series.map((s) => (
              <p key={s.name} className="flex items-center gap-2 text-brand-700">
                <span aria-hidden="true" className="h-0.5 w-3 rounded-full" style={{ backgroundColor: s.color }} />
                <span className="font-semibold tabular-nums text-brand-900">
                  {s.values[active] === null ? "Sin datos" : format(s.values[active] as number)}
                </span>
                {s.name}
              </p>
            ))}
          </Tooltip>
        )}
      </div>
    </div>
  );
}

export function ColumnChart({
  points,
  values,
  format,
  axisFormat,
  height = 220,
  ariaLabel,
  color = SERIES_COLORS[0],
}: {
  points: TimePoint[];
  values: number[];
  format: (value: number) => string;
  axisFormat: (value: number) => string;
  height?: number;
  ariaLabel: string;
  color?: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const nav = useIndexNavigation(points.length);
  const innerWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const innerHeight = height - MARGIN.top - MARGIN.bottom;
  const xs = xPositions(points.length, innerWidth);
  const max = niceMax(Math.max(0, ...values));
  const y = (value: number) => MARGIN.top + innerHeight * (1 - value / max);
  const band = innerWidth / Math.max(points.length, 1);
  const barWidth = Math.min(24, Math.max(4, band - 6));
  const every = tickEvery(points.length, innerWidth);
  const maxIndex = values.indexOf(Math.max(...values));
  const active = nav.active;

  return (
    <div ref={ref} className="relative">
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={ariaLabel}
          tabIndex={0}
          className="focus-ring block rounded-lg"
          onKeyDown={nav.onKeyDown}
          onBlur={() => nav.setActive(null)}
          onPointerLeave={() => nav.setActive(null)}
        >
          {[0, 0.5, 1].map((fraction) => (
            <g key={fraction}>
              <line x1={MARGIN.left} x2={MARGIN.left + innerWidth} y1={y(max * fraction)} y2={y(max * fraction)} stroke={GRID} strokeWidth={1} />
              <text x={MARGIN.left - 8} y={y(max * fraction)} dy="0.32em" textAnchor="end" fontSize={11} fill={AXIS_TEXT}>
                {axisFormat(max * fraction)}
              </text>
            </g>
          ))}
          {values.map((value, i) => {
            const top = y(value);
            const h = MARGIN.top + innerHeight - top;
            const x = xs[i] - barWidth / 2;
            const r = Math.min(4, h, barWidth / 2);
            return (
              <g key={points[i].label} onPointerEnter={() => nav.setActive(i)}>
                {/* Área de impacto: toda la banda, más grande que la barra. */}
                <rect x={xs[i] - band / 2} y={MARGIN.top} width={band} height={innerHeight} fill="transparent" />
                {h > 0 && (
                  <path
                    d={`M${x},${top + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + barWidth - r}Q${x + barWidth},${top} ${x + barWidth},${top + r}V${top + h}Z`}
                    fill={color}
                    opacity={active === null || active === i ? 1 : 0.55}
                  />
                )}
                {i === maxIndex && value > 0 && (
                  <text x={xs[i]} y={top - 6} textAnchor="middle" fontSize={11} fontWeight={600} fill="#172554">
                    {format(value)}
                  </text>
                )}
              </g>
            );
          })}
          <line x1={MARGIN.left} x2={MARGIN.left + innerWidth} y1={MARGIN.top + innerHeight} y2={MARGIN.top + innerHeight} stroke="#cbd5e1" strokeWidth={1} />
          {points.map((point, i) =>
            i % every === 0 ? (
              <text key={point.label} x={xs[i]} y={height - 8} textAnchor="middle" fontSize={11} fill={AXIS_TEXT}>
                {point.label}
              </text>
            ) : null,
          )}
        </svg>
      )}
      {active !== null && width > 0 && (
        <Tooltip x={xs[active]} y={MARGIN.top} width={width}>
          <p className="text-sm font-semibold tabular-nums text-brand-900">{format(values[active])}</p>
          <p className="text-brand-700">{points[active].detail}</p>
        </Tooltip>
      )}
    </div>
  );
}

function niceMax(value: number) {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

// --------------------------------------------------------------------- comparación por grupo

export function BarList({
  rows,
  format,
  max,
  color = SERIES_COLORS[0],
  emptyLabel = "Sin datos",
}: {
  rows: { key: string; label: string; value: number | null }[];
  format: (value: number) => string;
  max?: number;
  color?: string;
  emptyLabel?: string;
}) {
  const top = max ?? Math.max(0, ...rows.map((row) => row.value ?? 0));
  return (
    <ul className="space-y-2.5">
      {rows.map((row) => (
        <li key={row.key} className="grid grid-cols-[minmax(6rem,12rem)_1fr] items-center gap-3 sm:grid-cols-[minmax(8rem,16rem)_1fr]">
          <span className="truncate text-sm text-brand-900" title={row.label}>
            {row.label}
          </span>
          <span className="flex min-w-0 items-center gap-2">
            {row.value === null ? (
              <span className="text-xs text-brand-600">{emptyLabel}</span>
            ) : (
              <>
                <span
                  className="h-4 rounded-r min-w-0.5"
                  style={{ width: `${top > 0 ? (85 * row.value) / top : 0}%`, backgroundColor: color }}
                  aria-hidden="true"
                />
                <span className="shrink-0 text-xs font-semibold tabular-nums text-brand-900">{format(row.value)}</span>
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function StackedBars({
  rows,
  segments,
  emptyLabel,
}: {
  rows: { key: string; label: string; values: number[] }[];
  segments: { label: string; color: string }[];
  emptyLabel: string;
}) {
  const [hover, setHover] = useState<{ row: string; segment: number } | null>(null);
  const pct = new Intl.NumberFormat("es-SV", { style: "percent", maximumFractionDigits: 0 });
  return (
    <div>
      <Legend items={segments} />
      <ul className="space-y-2.5">
        {rows.map((row) => {
          const total = row.values.reduce((sum, value) => sum + value, 0);
          return (
            <li key={row.key} className="grid grid-cols-[minmax(6rem,12rem)_1fr] items-center gap-3 sm:grid-cols-[minmax(8rem,16rem)_1fr]">
              <span className="truncate text-sm text-brand-900" title={row.label}>
                {row.label}
              </span>
              {total === 0 ? (
                <span className="text-xs text-brand-600">{emptyLabel}</span>
              ) : (
                <span className="relative flex h-5 gap-0.5">
                  {row.values.map((value, i) =>
                    value > 0 ? (
                      <span
                        key={segments[i].label}
                        tabIndex={0}
                        role="img"
                        aria-label={`${row.label}: ${segments[i].label}, ${value} (${pct.format(value / total)})`}
                        onPointerEnter={() => setHover({ row: row.key, segment: i })}
                        onPointerLeave={() => setHover(null)}
                        onFocus={() => setHover({ row: row.key, segment: i })}
                        onBlur={() => setHover(null)}
                        className="focus-ring h-full first:rounded-l last:rounded-r"
                        style={{
                          width: `${(100 * value) / total}%`,
                          backgroundColor: segments[i].color,
                          opacity: hover && hover.row === row.key && hover.segment !== i ? 0.55 : 1,
                        }}
                      />
                    ) : null,
                  )}
                  {hover?.row === row.key && (
                    <span className="pointer-events-none absolute -top-9 left-0 z-10 whitespace-nowrap rounded-lg border border-brand-100 bg-white px-2.5 py-1 text-xs shadow-lg">
                      <span className="font-semibold tabular-nums text-brand-900">
                        {row.values[hover.segment]} · {pct.format(row.values[hover.segment] / total)}
                      </span>{" "}
                      <span className="text-brand-700">{segments[hover.segment].label}</span>
                    </span>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
