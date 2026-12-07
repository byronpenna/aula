import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { formatDateOnly } from "../lib/dates";
import { EnrollmentRecordCard } from "./AdmissionEnrollment";
import type { AdmissionDetail, ApprovalPreview } from "../lib/admissions";

// Registros de Alumnos y Tutores que deja una matrícula: la vista previa antes de
// aprobar una solicitud de las familias, y lo que efectivamente se creó o vinculó
// en una matrícula aprobada. Mismo formato en ambos casos para que el revisor
// reconozca después exactamente lo que confirmó.

function Badge({ tone, children }: { tone: "new" | "existing"; children: ReactNode }) {
  const classes =
    tone === "new"
      ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
      : "bg-sky-50 text-sky-800 ring-sky-200";
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${classes}`}>
      {children}
    </span>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="flex gap-2">
      <dt className="w-32 shrink-0 text-slate-600">{label}</dt>
      <dd className="min-w-0 break-words font-medium text-slate-900">{value}</dd>
    </div>
  );
}

function RecordCard({ title, badge, action, children }: {
  title: string;
  badge: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="flex flex-col gap-3 rounded-xl border border-brand-100 bg-white p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-brand-700">{title}</h3>
        {badge}
      </header>
      <dl className="space-y-1.5 text-sm">{children}</dl>
      {action && <div className="mt-auto pt-1">{action}</div>}
    </article>
  );
}

type StudentLike = {
  full_name: string;
  student_number: string;
  birth_date: string | null;
  track_name: string | null;
  option_label: string | null;
  program_name: string | null;
};

function StudentRows({ student }: { student: StudentLike }) {
  return (
    <>
      <Row label="Nombre" value={student.full_name} />
      <Row label="N.º de alumno" value={<span className="tabular-nums">{student.student_number}</span>} />
      <Row label="Nacimiento" value={student.birth_date ? formatDateOnly(student.birth_date) : null} />
      <Row label="Bachillerato" value={student.track_name} />
      <Row label={student.option_label ?? "Opción"} value={student.program_name} />
    </>
  );
}

type GuardianLike = {
  full_name: string;
  phone: string | null;
  national_id: string | null;
  email: string | null;
  relationship: string | null;
};

function GuardianRows({ guardian }: { guardian: GuardianLike }) {
  return (
    <>
      <Row label="Nombre" value={guardian.full_name} />
      <Row label="Relación" value={guardian.relationship ? <span className="capitalize">{guardian.relationship}</span> : null} />
      <Row label="Celular" value={guardian.phone} />
      <Row label="DUI" value={guardian.national_id} />
      <Row label="Correo" value={guardian.email} />
    </>
  );
}

/** Matrícula aprobada: lo que se creó (o se vinculó) en Alumnos y Tutores. */
export function AdmissionRecordsPanel({ records }: { records: NonNullable<AdmissionDetail["records"]> }) {
  const { student, guardian, enrollment } = records;
  return (
    <section aria-labelledby="admission-records" className="space-y-3 rounded-2xl border border-brand-100 bg-brand-50/50 p-4 sm:p-5">
      <div>
        <h2 id="admission-records" className="font-display text-lg font-semibold text-brand-900">Registros de esta matrícula</h2>
        <p className="text-sm text-slate-700">Así están hoy en Alumnos, Tutores y Contabilidad. Para modificarlos, ábralos en su sección.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {student && (
          <RecordCard
            title="Alumno"
            badge={<Badge tone={student.created ? "new" : "existing"}>{student.created ? "Creado con esta ficha" : "Ya existía, se vinculó"}</Badge>}
            action={<Link to={`/admin/students?selected=${student.id}`} className="admin-row-action">Ver en Alumnos</Link>}
          >
            <StudentRows student={student} />
          </RecordCard>
        )}
        {guardian && (
          <RecordCard
            title="Tutor"
            badge={<Badge tone={guardian.created ? "new" : "existing"}>{guardian.created ? "Creado con esta ficha" : "Ya existía, se vinculó"}</Badge>}
            action={<Link to={`/admin/guardians?selected=${guardian.id}`} className="admin-row-action">Ver en Tutores</Link>}
          >
            <GuardianRows guardian={guardian} />
          </RecordCard>
        )}
        {enrollment && <EnrollmentRecordCard record={enrollment} />}
      </div>
    </section>
  );
}

/** Solicitud de las familias: qué hará la aprobación, antes de confirmarla. */
export function ApprovalPreviewPanel({ preview, busy, onConfirm, onCancel, children, confirmLabel }: {
  preview: ApprovalPreview;
  confirmLabel?: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Inscripción y cobro de la matrícula, que se capturan antes de confirmar. */
  children?: ReactNode;
}) {
  const { student, guardian, blocking_error: blockingError } = preview;
  return (
    <div className="space-y-3">
      <div>
        <h3 className="font-display text-base font-semibold text-brand-900">Registros que se crearán al aprobar</h3>
        <p className="text-sm text-slate-700">Revíselos antes de confirmar. Si algo no cuadra, vuelva y corrija la ficha.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <RecordCard
          title="Alumno"
          badge={<Badge tone={student.action === "create" ? "new" : "existing"}>{student.action === "create" ? "Nuevo en Alumnos" : "Ya existe: se vinculará"}</Badge>}
        >
          <StudentRows student={student} />
          {student.action === "link" && (
            <p className="pt-1 text-xs text-slate-600">Se le asignará el bachillerato de esta ficha; sus demás datos en Alumnos no cambian.</p>
          )}
          {student.current_section && (
            <p className="text-xs text-slate-600">Ya está inscrito este año en {student.current_section}.</p>
          )}
        </RecordCard>
        {guardian ? (
          <RecordCard
            title="Tutor"
            badge={<Badge tone={guardian.action === "create" ? "new" : "existing"}>{guardian.action === "create" ? "Nuevo en Tutores" : "Ya existe: se reutilizará"}</Badge>}
          >
            <GuardianRows guardian={guardian} />
            <p className="pt-1 text-xs text-slate-600">
              {guardian.link_exists
                ? "Ya está vinculado a este alumno."
                : `Se vinculará al alumno como “${guardian.relationship}”.`}
              {guardian.fills.length > 0 && ` Se completará: ${guardian.fills.join(", ")}.`}
            </p>
          </RecordCard>
        ) : (
          <RecordCard title="Tutor" badge={<Badge tone="existing">Sin representante</Badge>}>
            <p className="text-sm text-slate-700">La ficha no trae representante; no se creará tutor.</p>
          </RecordCard>
        )}
      </div>
      {children}
      {blockingError && (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{blockingError}</p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="admin-row-action" disabled={busy} onClick={onCancel}>Volver a la ficha</button>
        <button type="button" disabled={busy || Boolean(blockingError)} onClick={onConfirm}
          className="focus-ring min-h-11 rounded-lg bg-emerald-700 px-5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60">
          {busy ? "Aprobando…" : confirmLabel ?? "Confirmar y aprobar"}
        </button>
      </div>
    </div>
  );
}
