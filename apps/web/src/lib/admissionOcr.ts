import { apiClient } from "./apiClient";

/** Lado mayor de la imagen que se sube: suficiente para leer letra manuscrita y
 * liviana para la Lambda (cada página viaja en su propia solicitud). */
const MAX_SIDE = 1800;
const JPEG_QUALITY = 0.85;
export const MAX_PAGES = 4;

export interface PreparedPage {
  name: string;
  /** data:image/jpeg;base64,… — se muestra junto al formulario para comparar. */
  dataUrl: string;
}

export interface OcrPageResult {
  is_admission_form: boolean;
  form: Record<string, unknown>;
  school_use: Record<string, unknown>;
  uncertain: string[];
  fields_read: number;
  model: string;
}

/** Lo que "Nueva matrícula" recibe para precargarse. */
export interface ScanDraft {
  form: Record<string, unknown>;
  school_use: Record<string, unknown>;
  uncertain: string[];
  fields_read: number;
  pages: PreparedPage[];
}

/** Gira según EXIF, reduce y convierte a JPEG en el navegador. */
export async function preparePage(file: File): Promise<PreparedPage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(`«${file.name}» no se pudo abrir. Use una foto JPG o PNG.`);
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("El navegador no permite procesar imágenes.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { name: file.name, dataUrl: canvas.toDataURL("image/jpeg", JPEG_QUALITY) };
}

export async function readPage(page: PreparedPage): Promise<OcrPageResult> {
  const data = page.dataUrl.slice(page.dataUrl.indexOf(",") + 1);
  const response = await apiClient.post<OcrPageResult>(
    "/admissions/ocr",
    { image: { media_type: "image/jpeg", data } },
    // La API corta a los ~30 s; un margen para la subida.
    { timeout: 40_000 },
  );
  return response.data;
}

function isEmpty(value: unknown) {
  return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
}

/** Une lo leído en cada página: cada una trae secciones distintas y lo vacío de
 * una no borra lo que otra sí leyó. */
function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function merge(base: unknown, next: unknown): unknown {
  if (isEmpty(next)) return base;
  if (isObject(base) && isObject(next)) {
    const result = { ...base };
    for (const [key, value] of Object.entries(next)) result[key] = merge(result[key], value);
    return result;
  }
  // Datos sueltos y listas: gana la primera página que los trae.
  return isEmpty(base) ? next : base;
}

export function mergeResults(pages: PreparedPage[], results: OcrPageResult[]): ScanDraft {
  let form: unknown = {};
  let schoolUse: unknown = {};
  const uncertain = new Set<string>();
  for (const result of results) {
    form = merge(form, result.form);
    schoolUse = merge(schoolUse, result.school_use);
    result.uncertain.forEach((path) => uncertain.add(path));
  }
  const draft = form as Record<string, any>;
  // En papel, la declaración se acepta al firmarla.
  if (draft.declaration?.guardian_signature_name) {
    draft.declaration = { ...draft.declaration, accepted: true };
  }
  return {
    form: draft,
    school_use: schoolUse as Record<string, unknown>,
    uncertain: [...uncertain].sort(),
    fields_read: results.reduce((total, result) => total + result.fields_read, 0),
    pages,
  };
}
