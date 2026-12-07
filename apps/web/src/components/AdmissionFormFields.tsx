import { useId, type ReactNode } from "react";
import {
  ENTRY_TYPE_LABELS,
  GRADE_LABELS,
  HOW_HEARD_LABELS,
  type AdmissionForm,
  type CatalogTrack,
  type SchoolUse,
} from "../lib/admissions";

// Mismo orden y numeración que el formulario impreso (Matrícula 2027 - CCFL), para
// que quien pasa una ficha en papel al sistema encuentre cada dato en su lugar.

type Errors = Record<string, string>;

/** Copia inmutable de `obj` con `path` ("a.b.0.c") reemplazado por `value`. */
function setIn<T>(obj: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split(".");
  const source = obj as any;
  const copy = Array.isArray(source) ? [...source] : { ...source };
  (copy as any)[head] = rest.length ? setIn(source[head], rest.join("."), value) : value;
  return copy as T;
}

function getIn(obj: unknown, path: string): any {
  return path.split(".").reduce((acc: any, key) => (acc == null ? acc : acc[key]), obj);
}

const inputClass =
  "focus-ring mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-700 aria-[invalid=true]:border-red-500";

export function FormSection({ number, title, children, description }: {
  number: string;
  title: string;
  children: ReactNode;
  description?: string;
}) {
  return (
    <section className="rounded-2xl border border-brand-100 bg-white p-4 shadow-sm shadow-brand-900/5 sm:p-6">
      <h2 className="flex items-baseline gap-3 border-b border-brand-100 pb-3 font-display text-lg font-semibold text-brand-900">
        {number && <span className="text-sm font-bold tabular-nums text-brand-600">{number}</span>}
        {title}
      </h2>
      {description && <p className="mt-3 text-sm text-slate-600">{description}</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </section>
  );
}

interface FieldCtx<T> {
  value: T;
  set: (path: string, value: unknown) => void;
  errors: Errors;
  disabled?: boolean;
  /** Campos leídos de una ficha escaneada con lectura dudosa: se resaltan hasta
   * que alguien los edita. Rutas completas ("student.nie", "school_use.shift"). */
  flagged?: ReadonlySet<string>;
  prefix?: string;
  markReviewed?: (path: string) => void;
}

/** Campos con lectura dudosa del OCR. */
export interface ReviewFlags {
  flagged: ReadonlySet<string>;
  onReviewed: (path: string) => void;
}

const FLAG_NOTE = "Lectura dudosa: compárelo con la ficha escaneada.";

function isFlagged<T>(ctx: FieldCtx<T>, path: string) {
  return !ctx.errors[path] && Boolean(ctx.flagged?.has(`${ctx.prefix ?? ""}${path}`));
}

function makeCtx<T>(value: T, onChange: (next: T) => void, errors: Errors, disabled: boolean | undefined,
  review: ReviewFlags | undefined, prefix = ""): FieldCtx<T> {
  return {
    value,
    errors,
    disabled,
    flagged: review?.flagged,
    prefix,
    markReviewed: (path) => {
      if (review?.flagged.has(`${prefix}${path}`)) review.onReviewed(`${prefix}${path}`);
    },
    set: (path, next) => {
      onChange(setIn(value, path, next));
      if (review?.flagged.has(`${prefix}${path}`)) review.onReviewed(`${prefix}${path}`);
    },
  };
}

function TextField<T>({ ctx, path, label, type = "text", required, wide, hint, autoComplete, inputMode }: {
  ctx: FieldCtx<T>;
  path: string;
  label: string;
  type?: string;
  required?: boolean;
  wide?: boolean | "full";
  hint?: string;
  autoComplete?: string;
  inputMode?: "text" | "tel" | "email" | "numeric";
}) {
  const id = useId();
  const error = ctx.errors[path];
  const flagged = isFlagged(ctx, path);
  const note = flagged ? FLAG_NOTE : hint;
  return (
    <div className={wide === "full" ? "sm:col-span-2 lg:col-span-3" : wide ? "sm:col-span-2" : ""}>
      <label htmlFor={id} className="text-sm font-medium text-slate-800">
        {label}
        {required && <span className="text-red-700" aria-hidden="true"> *</span>}
      </label>
      <input
        id={id}
        type={type}
        className={`${inputClass} ${flagged ? "border-amber-500! bg-amber-50!" : ""}`}
        value={getIn(ctx.value, path) ?? ""}
        onChange={(event) => ctx.set(path, event.target.value)}
        disabled={ctx.disabled}
        required={required}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : note ? `${id}-hint` : undefined}
        autoComplete={autoComplete ?? "off"}
        inputMode={inputMode}
        maxLength={type === "date" ? undefined : 300}
      />
      {note && !error && (
        <p id={`${id}-hint`} className={`mt-1 text-xs ${flagged ? "font-medium text-amber-800" : "text-slate-600"}`}>{note}</p>
      )}
      {error && <p id={`${id}-error`} className="mt-1 text-xs font-medium text-red-700">{error}</p>}
    </div>
  );
}

function TextArea<T>({ ctx, path, label }: { ctx: FieldCtx<T>; path: string; label: string }) {
  const id = useId();
  const flagged = isFlagged(ctx, path);
  return (
    <div className="sm:col-span-2 lg:col-span-3">
      <label htmlFor={id} className="text-sm font-medium text-slate-800">{label}</label>
      {flagged && <p className="text-xs font-medium text-amber-800">{FLAG_NOTE}</p>}
      <textarea
        id={id}
        rows={2}
        maxLength={2000}
        className={`${inputClass} ${flagged ? "border-amber-500! bg-amber-50!" : ""}`}
        value={getIn(ctx.value, path) ?? ""}
        onChange={(event) => ctx.set(path, event.target.value)}
        disabled={ctx.disabled}
      />
    </div>
  );
}

function Choice<T>({ ctx, path, legend, options, required, wide }: {
  ctx: FieldCtx<T>;
  path: string;
  legend: string;
  options: [string | boolean, string][];
  required?: boolean;
  wide?: boolean;
}) {
  const name = useId();
  const error = ctx.errors[path];
  const current = getIn(ctx.value, path);
  return (
    <fieldset className={wide ? "sm:col-span-2 lg:col-span-3" : ""} aria-invalid={Boolean(error)}>
      <legend className="text-sm font-medium text-slate-800">
        {legend}
        {required && <span className="text-red-700" aria-hidden="true"> *</span>}
      </legend>
      <div className="mt-1 flex flex-wrap gap-2">
        {options.map(([optionValue, optionLabel]) => {
          const checked = current === optionValue;
          return (
            <label
              key={String(optionValue)}
              className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                checked ? "border-brand-600 bg-brand-50 font-medium text-brand-900" : "border-slate-300 bg-white text-slate-800"
              } ${ctx.disabled ? "cursor-default opacity-80" : "hover:border-brand-300"}`}
            >
              <input
                type="radio"
                name={name}
                className="accent-brand-600"
                checked={checked}
                disabled={ctx.disabled}
                onChange={() => ctx.set(path, optionValue)}
              />
              {optionLabel}
            </label>
          );
        })}
      </div>
      {error && <p className="mt-1 text-xs font-medium text-red-700">{error}</p>}
      {isFlagged(ctx, path) && <p className="mt-1 text-xs font-medium text-amber-800">{FLAG_NOTE}</p>}
    </fieldset>
  );
}

function optionCardClass(checked: boolean, disabled?: boolean) {
  return `flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
    checked ? "border-brand-600 bg-brand-50 font-medium text-brand-900" : "border-slate-300 bg-white text-slate-800"
  } ${disabled ? "cursor-default opacity-80" : "hover:border-brand-300"}`;
}

/** Sección 03: tipo de bachillerato y, si ese tipo lo pide, su diplomado o
 * especialidad. Lo desactivado en el catálogo no se ofrece, salvo que sea lo que
 * la ficha ya tiene (corrección de una solicitud vieja). */
function AcademicChoice({ ctx, catalog, onChange }: {
  ctx: FieldCtx<AdmissionForm>;
  catalog: CatalogTrack[];
  onChange: (next: AdmissionForm) => void;
}) {
  const { value, errors, disabled } = ctx;
  const selectedTrack = value.academic.track;
  const tracks = catalog.filter((track) => track.active !== false || track.code === selectedTrack);
  const track = catalog.find((item) => item.code === selectedTrack);
  const programs = (track?.programs ?? []).filter(
    (program) => program.active !== false || program.code === value.academic.program,
  );
  const trackLegendId = useId();

  function chooseTrack(code: string) {
    if (code === selectedTrack) return;
    onChange({ ...value, academic: { ...value.academic, track: code, program: "" } });
    ctx.markReviewed?.("academic.track");
  }

  return (
    <>
      <fieldset className="sm:col-span-2 lg:col-span-3" aria-invalid={Boolean(errors["academic.track"])}
        aria-labelledby={trackLegendId}>
        <legend id={trackLegendId} className="text-sm font-medium text-slate-800">
          Tipo de bachillerato<span className="text-red-700" aria-hidden="true"> *</span>
        </legend>
        {tracks.length === 0 ? (
          <p className="mt-2 text-sm text-slate-600">
            El colegio todavía no ha configurado los bachilleratos disponibles.
          </p>
        ) : (
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {tracks.map((item) => (
              <label key={item.code} className={optionCardClass(item.code === selectedTrack, disabled)}>
                <input type="radio" name="academic-track" className="accent-brand-600"
                  checked={item.code === selectedTrack} disabled={disabled}
                  onChange={() => chooseTrack(item.code)} />
                {item.name}
                {item.active === false && <span className="text-xs text-slate-500">(ya no se ofrece)</span>}
              </label>
            ))}
          </div>
        )}
        {errors["academic.track"] && (
          <p className="mt-1 text-xs font-medium text-red-700">{errors["academic.track"]}</p>
        )}
        {isFlagged(ctx, "academic.track") && <p className="mt-1 text-xs font-medium text-amber-800">{FLAG_NOTE}</p>}
      </fieldset>

      {track?.option_label && (
        <fieldset className="sm:col-span-2 lg:col-span-3" aria-invalid={Boolean(errors["academic.program"])}>
          <legend className="text-sm font-medium text-slate-800">
            {track.option_label}<span className="text-red-700" aria-hidden="true"> *</span>
            <span className="block text-xs font-normal text-slate-600">{track.name}</span>
          </legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {programs.map((program) => {
              const checked = value.academic.program === program.code;
              return (
                <label key={program.code} className={optionCardClass(checked, disabled)}>
                  <input type="radio" name="academic-program" className="accent-brand-600" checked={checked}
                    disabled={disabled} onChange={() => ctx.set("academic.program", program.code)} />
                  {program.name}
                  {program.active === false && <span className="text-xs text-slate-500">(ya no se ofrece)</span>}
                </label>
              );
            })}
          </div>
          {errors["academic.program"] && (
            <p className="mt-1 text-xs font-medium text-red-700">{errors["academic.program"]}</p>
          )}
          {isFlagged(ctx, "academic.program") && (
            <p className="mt-1 text-xs font-medium text-amber-800">{FLAG_NOTE}</p>
          )}
        </fieldset>
      )}
    </>
  );
}

const YES_NO: [boolean, string][] = [[true, "Sí"], [false, "No"]];

function ParentFields({ ctx, who, title }: { ctx: FieldCtx<AdmissionForm>; who: "father" | "mother"; title: string }) {
  const base = `family.${who}`;
  return (
    <>
      <h3 className="pt-2 text-sm font-semibold uppercase tracking-wide text-brand-700 sm:col-span-2 lg:col-span-3">{title}</h3>
      <TextField ctx={ctx} path={`${base}.full_name`} label="Nombre completo" wide />
      <TextField ctx={ctx} path={`${base}.dui`} label="DUI" />
      <TextField ctx={ctx} path={`${base}.address`} label="Dirección de residencia" wide="full" />
      <TextField ctx={ctx} path={`${base}.phone`} label="Celular" type="tel" inputMode="tel" />
      <TextField ctx={ctx} path={`${base}.workplace`} label="Lugar de trabajo" />
      <TextField ctx={ctx} path={`${base}.occupation`} label="Profesión u oficio" />
    </>
  );
}

export function AdmissionFormFields({ value, onChange, catalog, errors = {}, disabled, review }: {
  value: AdmissionForm;
  onChange: (next: AdmissionForm) => void;
  /** Bachilleratos del colegio: el público ya viene filtrado a lo activo; el
   * interno trae también lo desactivado (se oculta salvo que la ficha lo tenga). */
  catalog: CatalogTrack[];
  errors?: Errors;
  disabled?: boolean;
  review?: ReviewFlags;
}) {
  const ctx = makeCtx(value, onChange, errors, disabled, review);

  function copyParentToGuardian(who: "father" | "mother") {
    const parent = value.family[who];
    onChange({
      ...value,
      guardian: {
        ...value.guardian,
        who,
        full_name: parent.full_name || value.guardian.full_name,
        dui: parent.dui || value.guardian.dui,
        address: parent.address || value.guardian.address,
        phone: parent.phone || value.guardian.phone,
        relationship: who === "father" ? "Padre" : "Madre",
        work_and_occupation:
          [parent.workplace, parent.occupation].filter(Boolean).join(" — ") || value.guardian.work_and_occupation,
      },
    });
  }

  const guardianWho = value.guardian.who;

  return (
    <div className="space-y-5">
      <FormSection number="" title="Tipo de ingreso">
        <Choice ctx={ctx} path="entry_type" legend="Tipo de ingreso" required wide
          options={Object.entries(ENTRY_TYPE_LABELS)} />
      </FormSection>

      <FormSection number="01" title="Datos del estudiante">
        <TextField ctx={ctx} path="student.first_names" label="Nombres según partida de nacimiento" required wide />
        <TextField ctx={ctx} path="student.last_names" label="Apellidos según partida de nacimiento" required />
        <TextField ctx={ctx} path="student.nie" label="NIE" hint="Número de Identificación Estudiantil" />
        <TextField ctx={ctx} path="student.dui" label="DUI del estudiante (si posee)" />
        <TextField ctx={ctx} path="student.birth_date" label="Fecha de nacimiento" type="date" required />
        <TextField ctx={ctx} path="student.nationality" label="Nacionalidad" />
        <Choice ctx={ctx} path="student.sex" legend="Sexo" required options={[["M", "Masculino"], ["F", "Femenino"]]} />
        <TextField ctx={ctx} path="student.phone" label="Celular del estudiante" type="tel" inputMode="tel" />
        <TextField ctx={ctx} path="student.email" label="Correo electrónico" type="email" inputMode="email" wide />
      </FormSection>

      <FormSection number="02" title="Residencia y procedencia académica">
        <TextField ctx={ctx} path="residence.address" label="Dirección completa de residencia" wide="full" />
        <TextField ctx={ctx} path="residence.department" label="Departamento" />
        <TextField ctx={ctx} path="residence.municipality" label="Municipio" />
        <TextField ctx={ctx} path="residence.district" label="Distrito" />
        <Choice ctx={ctx} path="residence.zone" legend="Zona" options={[["urban", "Urbana"], ["rural", "Rural"]]} />
        <Choice ctx={ctx} path="residence.transport" legend="Transporte" wide
          options={[["own", "Propio"], ["public", "Público"], ["family", "Familiar"], ["other", "Otro"]]} />
        {value.residence.transport === "other" && (
          <TextField ctx={ctx} path="residence.transport_other" label="¿Qué otro transporte?" />
        )}
        <TextField ctx={ctx} path="residence.previous_school" label="Centro educativo de procedencia" wide />
        <TextField ctx={ctx} path="residence.last_grade_passed" label="Último grado aprobado y año" />
        <TextField ctx={ctx} path="residence.current_grade_section"
          label="Estudiantes del colegio: grado y sección cursados este año" wide="full" />
      </FormSection>

      <FormSection number="03" title="Inscripción académica" description="Seleccione el tipo de bachillerato y, si corresponde, su diplomado o especialidad.">
        <Choice ctx={ctx} path="academic.grade" legend="Grado solicitado" required wide
          options={Object.entries(GRADE_LABELS)} />
        <AcademicChoice ctx={ctx} catalog={catalog} onChange={onChange} />
      </FormSection>

      <FormSection number="04" title="Salud y apoyos para la atención educativa"
        description="Adjunte respaldo médico cuando corresponda. La declaración de medicamentos no autoriza su administración.">
        <TextArea ctx={ctx} path="health.conditions" label="Enfermedades o alergias" />
        <TextArea ctx={ctx} path="health.medications" label="Medicamentos prescritos de uso permanente" />
        <TextArea ctx={ctx} path="health.support_needs" label="Discapacidad, apoyos o indicaciones que el colegio debe conocer" />
      </FormSection>

      <FormSection number="05" title="Datos familiares">
        <ParentFields ctx={ctx} who="father" title="Padre" />
        <ParentFields ctx={ctx} who="mother" title="Madre" />
        <div className="border-t border-slate-100 sm:col-span-2 lg:col-span-3" />
        <Choice ctx={ctx} path="family.lives_with" legend="Convive con" wide
          options={[["both", "Padre y madre"], ["father", "Padre"], ["mother", "Madre"], ["other", "Otros"]]} />
        {value.family.lives_with === "other" && (
          <TextField ctx={ctx} path="family.lives_with_other" label="¿Con quién convive?" wide />
        )}
        <TextField ctx={ctx} path="family.economic_dependent_of" label="Depende económicamente de" />
        <TextField ctx={ctx} path="family.household_members" label="Miembros del hogar" type="number" inputMode="numeric" />
        <Choice ctx={ctx} path="family.student_works" legend="El estudiante trabaja" options={YES_NO} />
        <Choice ctx={ctx} path="family.student_has_children" legend="El estudiante tiene hijos" options={YES_NO} />
      </FormSection>

      <FormSection number="06" title="Representante y contacto principal">
        <Choice ctx={ctx} path="guardian.who" legend="El representante es" required wide
          options={[["father", "Padre"], ["mother", "Madre"], ["other", "Otra persona"]]} />
        {(guardianWho === "father" || guardianWho === "mother") && !disabled && (
          <div className="sm:col-span-2 lg:col-span-3">
            <button type="button" className="admin-row-action" onClick={() => copyParentToGuardian(guardianWho)}>
              Usar los datos {guardianWho === "father" ? "del padre" : "de la madre"} de la sección 05
            </button>
            <p className="mt-1 text-xs text-slate-600">Luego complete solo los datos que falten.</p>
          </div>
        )}
        <TextField ctx={ctx} path="guardian.full_name" label="Nombre completo" required wide />
        <TextField ctx={ctx} path="guardian.dui" label="DUI" />
        <TextField ctx={ctx} path="guardian.relationship" label="Parentesco" />
        <TextField ctx={ctx} path="guardian.address" label="Dirección de residencia" wide />
        <TextField ctx={ctx} path="guardian.phone" label="Celular principal" type="tel" inputMode="tel" required />
        <Choice ctx={ctx} path="guardian.whatsapp" legend="¿Tiene WhatsApp?" options={YES_NO} />
        <TextField ctx={ctx} path="guardian.alt_phone" label="Teléfono alternativo" type="tel" inputMode="tel" />
        <TextField ctx={ctx} path="guardian.email" label="Correo electrónico" type="email" inputMode="email" />
        <TextField ctx={ctx} path="guardian.work_and_occupation" label="Lugar de trabajo y profesión u oficio" wide="full" />
      </FormSection>

      <FormSection number="07" title="Emergencias y personas autorizadas para retiro">
        <TextField ctx={ctx} path="emergency.contact_name" label="Contacto de emergencia alternativo" />
        <TextField ctx={ctx} path="emergency.relationship" label="Parentesco" />
        <TextField ctx={ctx} path="emergency.phone" label="Teléfono" type="tel" inputMode="tel" />
        <p className="pt-2 text-sm text-slate-700 sm:col-span-2 lg:col-span-3">
          Personas autorizadas para retirar al estudiante, previa verificación de identidad por el colegio.
        </p>
        {value.emergency.authorized_pickups.map((_, index) => (
          <div key={index} className="contents">
            <TextField ctx={ctx} path={`emergency.authorized_pickups.${index}.full_name`}
              label={`Persona autorizada ${index + 1}: nombre completo`} />
            <TextField ctx={ctx} path={`emergency.authorized_pickups.${index}.relationship`} label="Parentesco" />
            <TextField ctx={ctx} path={`emergency.authorized_pickups.${index}.dui`} label="DUI" />
          </div>
        ))}
      </FormSection>

      <FormSection number="08" title="Declaración y firmas">
        <div className="sm:col-span-2 lg:col-span-3">
          <label className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${
            errors["declaration.accepted"] ? "border-red-500" : "border-slate-300"} bg-slate-50`}>
            <input type="checkbox" className="mt-0.5 size-5 accent-brand-600" checked={value.declaration.accepted}
              disabled={disabled} onChange={(event) => ctx.set("declaration.accepted", event.target.checked)} />
            <span>
              Declaro que los datos proporcionados son correctos y me comprometo a comunicar sus cambios.
              La información se utilizará para la matrícula, la atención educativa y la comunicación
              familiar, con acceso restringido al personal autorizado.
              <span className="text-red-700" aria-hidden="true"> *</span>
            </span>
          </label>
          {errors["declaration.accepted"] && (
            <p className="mt-1 text-xs font-medium text-red-700">{errors["declaration.accepted"]}</p>
          )}
        </div>
        <TextField ctx={ctx} path="declaration.guardian_signature_name" label="Nombre del representante (firma)" required wide />
        <TextField ctx={ctx} path="declaration.student_signature_name" label="Nombre del estudiante (firma)" />
      </FormSection>

      {value.entry_type !== "returning" && (
        <FormSection number="" title="¿Cómo conoció el colegio?">
          <Choice ctx={ctx} path="how_heard" legend="Nuevo ingreso: ¿cómo conoció el colegio?" wide
            options={Object.entries(HOW_HEARD_LABELS)} />
        </FormSection>
      )}
    </div>
  );
}

export function SchoolUseFields({ value, onChange, disabled, review }: {
  value: SchoolUse;
  onChange: (next: SchoolUse) => void;
  disabled?: boolean;
  review?: ReviewFlags;
}) {
  const ctx = makeCtx(value, onChange, {}, disabled, review, "school_use.");
  return (
    <FormSection number="09" title="Uso exclusivo del colegio">
      <TextField ctx={ctx} path="enrollment_date" label="Fecha de matrícula" type="date" />
      <TextField ctx={ctx} path="file_number" label="Número de expediente" />
      {value.assigned_section && (
        // Se asigna al aprobar, con la sección real del año (ver "Inscripción y pago").
        <div>
          <p className="text-sm font-medium text-slate-800">Sección asignada</p>
          <p className="mt-1 flex min-h-11 items-center text-sm font-medium text-slate-900">{value.assigned_section}</p>
        </div>
      )}
      <Choice ctx={ctx} path="shift" legend="Turno" options={[["Matutino", "Matutino"], ["Vespertino", "Vespertino"]]} />
      <Choice ctx={ctx} path="documentation" legend="Documentación" wide
        options={[["complete", "Completa"], ["pending", "Con pendientes"]]} />
      {value.documentation === "pending" && (
        <>
          <TextArea ctx={ctx} path="pending_documents" label="Documentos pendientes y observaciones" />
          <TextField ctx={ctx} path="documents_due_date" label="Fecha comprometida de entrega" type="date" />
        </>
      )}
    </FormSection>
  );
}
