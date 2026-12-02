import Link from "next/link";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { SCHOOL_PHONE, SCHOOL_PHONE_HREF } from "@/lib/config";

export default function NotFound() {
  return (
    <>
      <Header />
      <main>
        <section className="py-24">
          <div className="mx-auto max-w-2xl px-6">
            <h1 className="font-display text-3xl font-extrabold text-brand-900 sm:text-4xl">
              No encontramos esta página
            </h1>
            <p className="mt-4 text-lg text-brand-700">
              Puede que el enlace esté incompleto o que la página ya no exista. Desde el inicio
              puedes ver la oferta académica, las noticias y cómo contactarnos.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                href="/"
                className="focus-ring inline-flex items-center rounded-full bg-brand-900 px-6 py-3 text-sm font-semibold text-white hover:bg-brand-800"
              >
                Ir al inicio
              </Link>
              <a
                href={`tel:${SCHOOL_PHONE_HREF}`}
                className="focus-ring rounded text-sm font-semibold text-brand-800 underline underline-offset-4 hover:text-brand-900"
              >
                Llamar al colegio: {SCHOOL_PHONE}
              </a>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
