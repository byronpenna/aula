// Paleta categórica validada (scripts/validate_palette.js, modo claro): azul y
// naranja pasan separación CVD; el naranja queda bajo 3:1 de contraste, por eso
// las líneas llevan etiqueta directa al final y existe la vista de tabla.
export const SERIES_COLORS = ["#257de0", "#f47230"] as const;
// Colores de estado (significan bien / alerta / grave / crítico) y un gris neutro
// para "sin resolver"; siempre acompañados de etiqueta en leyenda y tooltip.
export const STATUS_COLORS = {
  good: "#0aac23",
  warning: "#fbb315",
  serious: "#f18a59",
  critical: "#dc3c3d",
  neutral: "#b8c2cc",
} as const;
