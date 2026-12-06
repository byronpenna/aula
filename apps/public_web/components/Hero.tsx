import type { CSSProperties } from "react";
import Image from "next/image";
import { AULA_VIRTUAL_URL, SCHOOL_NAME } from "@/lib/config";
import { ArrowRightIcon, SparkIcon } from "./icons";
import { EspecialidadesScramble } from "./EspecialidadesScramble";

// Fundido de la foto con el azul del fondo mediante máscara (sin capas
// encima, que dejaban líneas finas en los bordes).
const HERO_PHOTO_FADE: CSSProperties = {
  maskImage:
    "linear-gradient(to right, transparent, #000 28%), linear-gradient(to bottom, transparent, #000 16%, #000 84%, transparent)",
  maskComposite: "intersect",
  WebkitMaskImage:
    "linear-gradient(to right, transparent, #000 28%), linear-gradient(to bottom, transparent, #000 16%, #000 84%, transparent)",
  WebkitMaskComposite: "source-in",
};

const HERO_BAND_FADE: CSSProperties = {
  maskImage: "linear-gradient(to bottom, transparent, #000 22%)",
  WebkitMaskImage: "linear-gradient(to bottom, transparent, #000 22%)",
};

export function Hero() {
  return (
    <section id="top" className="relative overflow-hidden bg-brand-900">
      {/* Foto de fondo en pantallas medianas y grandes: se muestra completa
          (alumnas y letrero de matrícula) a la derecha, cerca de su tamaño real
          para que no se pixelee, y se funde con el azul por los bordes. */}
      <div
        aria-hidden="true"
        className="absolute right-0 top-1/2 hidden aspect-[1740/964] w-[52%] -translate-y-1/2 lg:block xl:w-[56%]"
        style={HERO_PHOTO_FADE}
      >
        <Image
          src="/img/hero_fondo.webp"
          alt=""
          fill
          priority
          sizes="(min-width: 1280px) 56vw, 52vw"
          className="object-cover"
        />
      </div>

      <div className="relative mx-auto max-w-6xl px-6 pt-20 lg:py-28">
        <div className="max-w-xl lg:max-w-lg">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold tracking-wide text-white ring-1 ring-inset ring-white/20">
            <SparkIcon className="h-3.5 w-3.5 text-accent-300" />
            Admisiones 2027 abiertas
          </span>

          <h1 className="font-display mt-5 text-4xl font-extrabold leading-tight text-white sm:text-5xl">
            Formamos personas íntegras para un mundo en cambio
          </h1>

          <p className="mt-5 max-w-md text-lg leading-relaxed text-brand-100">
            En {SCHOOL_NAME} acompañamos a cada estudiante desde preescolar hasta bachillerato,
            bajo el lema <span className="text-accent-300">Dios, Patria y Ciencia</span>, con una
            comunidad cercana y docentes comprometidos.
          </p>

          <EspecialidadesScramble />

          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
            <a
              href="#matricula"
              className="focus-ring group inline-flex items-center justify-center gap-2 rounded-full bg-accent-400 px-6 py-3.5 text-sm font-bold text-brand-900 shadow-md transition-transform hover:-translate-y-0.5 hover:bg-accent-300"
            >
              Matrícula 2027
              <ArrowRightIcon className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </a>
            <a
              href={AULA_VIRTUAL_URL}
              className="focus-ring inline-flex items-center justify-center rounded-full px-6 py-3.5 text-sm font-semibold text-white ring-1 ring-inset ring-white/40 transition-colors hover:bg-white/10"
            >
              Ya soy familia: Aula Virtual
            </a>
          </div>
        </div>

        {/* En celular y tableta la foto va completa debajo de los botones. */}
        <div
          aria-hidden="true"
          className="relative -mx-6 mt-12 aspect-[1740/964] lg:hidden"
          style={HERO_BAND_FADE}
        >
          <Image src="/img/hero_fondo.webp" alt="" fill sizes="100vw" className="object-cover" />
        </div>
      </div>
    </section>
  );
}
