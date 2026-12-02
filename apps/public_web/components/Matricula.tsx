import { ENROLLMENT_REQUIREMENTS, ENROLLMENT_STEPS, ENROLLMENT_YEAR } from "@/lib/admisiones";
import { SCHOOL_PHONE, SCHOOL_PHONE_HREF, SCHOOL_SCHEDULE } from "@/lib/config";
import { CheckIcon, ClockIcon, PhoneIcon } from "./icons";

export function Matricula() {
  return (
    <section id="matricula" className="scroll-mt-20 bg-white py-20">
      <div className="mx-auto grid max-w-6xl gap-12 px-6 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
        <div>
          <h2 className="font-display text-3xl font-extrabold text-brand-900 sm:text-4xl">
            Matrícula {ENROLLMENT_YEAR} en tres pasos
          </h2>
          <p className="mt-4 max-w-xl text-lg text-brand-800">
            Inscribir a tu hijo o hija es sencillo. Te acompañamos en cada paso, desde la primera
            llamada hasta su primer día de clases.
          </p>

          <ol className="mt-10 space-y-8">
            {ENROLLMENT_STEPS.map((step, index) => (
              <li key={step.title} className="flex gap-5">
                <span
                  aria-hidden="true"
                  className="font-display flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-900 text-base font-bold text-white"
                >
                  {index + 1}
                </span>
                <div>
                  <h3 className="font-display text-lg font-bold text-brand-900">{step.title}</h3>
                  <p className="mt-1 text-brand-800">{step.description}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="rounded-3xl bg-brand-50 p-6 sm:p-8">
          <h3 className="font-display text-lg font-bold text-brand-900">Documentos que necesitas</h3>
          <ul className="mt-5 space-y-3">
            {ENROLLMENT_REQUIREMENTS.map((requirement) => (
              <li key={requirement} className="flex gap-3 text-brand-900">
                <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" />
                <span>{requirement}</span>
              </li>
            ))}
          </ul>

          <div className="mt-8 border-t border-brand-100 pt-6">
            {SCHOOL_SCHEDULE && (
              <p className="flex items-center gap-2 text-sm text-brand-800">
                <ClockIcon className="h-4 w-4 shrink-0 text-brand-700" />
                Atención en secretaría: {SCHOOL_SCHEDULE}
              </p>
            )}
            <a
              href={`tel:${SCHOOL_PHONE_HREF}`}
              className="focus-ring mt-4 inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-full bg-brand-900 px-6 py-3.5 text-sm font-semibold text-white hover:bg-brand-800 sm:w-auto"
            >
              <PhoneIcon className="h-4 w-4" />
              Llamar: {SCHOOL_PHONE}
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
