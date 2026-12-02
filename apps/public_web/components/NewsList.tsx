"use client";

import { useEffect, useState } from "react";
import { FacebookIcon } from "@/components/icons";
import { SCHOOL_FACEBOOK_URL } from "@/lib/config";
import {
  listPublishedNews,
  NEWS_API_CONFIGURED,
  type PublishedNewsPost,
} from "@/lib/publicNewsApi";

// Sin API configurada o si falla, el visitante no ve un error técnico: el
// colegio publica sus avisos en Facebook, así que lo mandamos allí.
function NewsOnFacebook({ intro }: { intro: string }) {
  return (
    <div className="mt-10 rounded-2xl bg-brand-50 p-6 sm:p-8">
      <p className="text-brand-900">{intro}</p>
      <a
        href={SCHOOL_FACEBOOK_URL}
        target="_blank"
        rel="noreferrer noopener"
        className="focus-ring mt-5 inline-flex items-center gap-2 rounded-full bg-brand-900 px-5 py-3 text-sm font-semibold text-white hover:bg-brand-800"
      >
        <FacebookIcon className="h-4 w-4" />
        Ver avisos en Facebook
      </a>
    </div>
  );
}

export function NewsList() {
  const [news, setNews] = useState<PublishedNewsPost[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!NEWS_API_CONFIGURED) return;
    listPublishedNews()
      .then(setNews)
      .catch(() => setFailed(true));
  }, []);

  if (!NEWS_API_CONFIGURED || failed) {
    return (
      <NewsOnFacebook intro="Por ahora, los avisos y novedades del colegio se publican en nuestra página de Facebook." />
    );
  }

  if (news === null) {
    return <p className="mt-8 text-sm text-brand-500">Cargando noticias…</p>;
  }

  if (news.length === 0) {
    return (
      <NewsOnFacebook intro="Todavía no hay noticias publicadas aquí. Mientras tanto, puedes ver los avisos del colegio en Facebook." />
    );
  }

  return (
    <div className="mt-10 grid gap-6">
      {news.map((item) => (
        <article
          key={item.id}
          className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-brand-100 sm:p-8"
        >
          {item.published_at && (
            <p className="text-xs font-semibold uppercase tracking-wide text-accent-500">
              {new Date(item.published_at).toLocaleDateString("es-SV", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </p>
          )}
          <h2 className="font-display mt-1 text-xl font-bold text-brand-900 sm:text-2xl">
            {item.title}
          </h2>
          {item.cover_image_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={item.cover_image_url}
              alt={item.title}
              className="mt-4 max-h-96 w-full rounded-xl object-cover"
            />
          )}
          <p className="mt-4 whitespace-pre-line text-brand-700">{item.body}</p>
        </article>
      ))}
    </div>
  );
}
