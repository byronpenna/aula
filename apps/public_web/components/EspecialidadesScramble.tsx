"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BACHILLERATOS } from "@/lib/bachilleratos";

const NAMES = BACHILLERATOS.map((b) => b.titulo);
const GLYPHS = "ABCDEFGHIJKLMNÑOPQRSTUVWXYZ#%&*+=?";
const SCRAMBLE_MS = 900; // tiempo de transición entre un nombre y el siguiente
const HOLD_MS = 2200; // tiempo que cada nombre queda quieto y legible

function randomGlyph() {
  return GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
}

// Mezcla de `from` a `to`: cada letra se "asienta" de izquierda a derecha y,
// mientras no se asienta, muestra un carácter al azar. Los espacios se
// respetan para que la palabra conserve su forma.
function frame(from: string, to: string, progress: number) {
  const length = Math.max(from.length, to.length);
  let out = "";
  for (let i = 0; i < length; i++) {
    const settleAt = (i / length) * 0.75 + 0.25;
    const target = to[i] ?? "";
    if (progress >= settleAt) {
      out += target;
    } else if (target === " " || (from[i] === " " && progress < 0.15)) {
      out += " ";
    } else if (progress < 0.1) {
      out += from[i] ?? "";
    } else {
      out += target === "" ? (Math.random() < 1 - progress ? randomGlyph() : "") : randomGlyph();
    }
  }
  return out;
}

export function EspecialidadesScramble() {
  const [text, setText] = useState(NAMES[0]);
  const paused = useRef(false);

  useEffect(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let index = 0;
    let raf = 0;
    let timer: ReturnType<typeof setTimeout>;

    const next = () => {
      if (paused.current || document.hidden) {
        timer = setTimeout(next, 500);
        return;
      }
      const from = NAMES[index];
      index = (index + 1) % NAMES.length;
      const to = NAMES[index];

      if (reduceMotion) {
        setText(to);
        timer = setTimeout(next, HOLD_MS + SCRAMBLE_MS);
        return;
      }

      const start = performance.now();
      let lastPaint = 0;
      const tick = (now: number) => {
        const progress = Math.min((now - start) / SCRAMBLE_MS, 1);
        // ~20 cuadros por segundo: suficiente para el efecto, sin parpadeo excesivo.
        if (now - lastPaint > 50 || progress === 1) {
          setText(progress === 1 ? to : frame(from, to, progress));
          lastPaint = now;
        }
        if (progress < 1) raf = requestAnimationFrame(tick);
        else timer = setTimeout(next, HOLD_MS);
      };
      raf = requestAnimationFrame(tick);
    };

    timer = setTimeout(next, HOLD_MS);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <Link
      href="/oferta-academica"
      onMouseEnter={() => (paused.current = true)}
      onMouseLeave={() => (paused.current = false)}
      onFocus={() => (paused.current = true)}
      onBlur={() => (paused.current = false)}
      className="focus-ring group mt-6 inline-flex max-w-full flex-col rounded-lg"
    >
      <span className="sr-only">
        Bachilleratos en {NAMES.join(", ")}. Ver la oferta académica.
      </span>
      <span aria-hidden="true" className="text-base font-semibold text-brand-100">
        Opción de bachillerato
      </span>
      {/* Todos los nombres apilados e invisibles reservan el ancho del más
          largo, así el texto que cambia no mueve el resto de la portada. */}
      <span aria-hidden="true" className="font-display mt-1 grid text-[1.75rem] font-extrabold leading-tight sm:text-5xl lg:text-[2.75rem] xl:text-5xl">
        {NAMES.map((name) => (
          <span key={name} className="invisible col-start-1 row-start-1 whitespace-nowrap">
            {name}
          </span>
        ))}
        <span className="col-start-1 row-start-1 whitespace-pre text-accent-300 underline-offset-8 group-hover:underline">
          {text}
        </span>
      </span>
    </Link>
  );
}
