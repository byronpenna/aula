import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { apiClient } from "../lib/apiClient";
import type { Book, WompiCheckout } from "../lib/types";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { EmptyState, ErrorState, LoadingState } from "../components/States";
import { formatMoney as money } from "../lib/money";

export function BookDetailPage() {
  const { bookId } = useParams<{ bookId: string }>();
  const [checkoutError, setCheckoutError] = useState<unknown>(null);
  const [params, setParams] = useSearchParams();
  const orderId = params.get("paypal") === "return" ? params.get("token") : null;
  const queryClient = useQueryClient();
  const { activeSchoolId } = useAuth();
  const gateway = useQuery({
    queryKey: ["payment-gateway", activeSchoolId],
    queryFn: async () => (await apiClient.get<{ provider: "wompi" | "paypal"; available: boolean }>("/payment-gateway")).data,
    staleTime: 0,
  });
  const configured = gateway.data?.available;
  const providerName = gateway.data?.provider === "paypal" ? "PayPal" : "Wompi";

  const capture = useMutation({
    mutationFn: async () => {
      await apiClient.post(`/books/${bookId}/purchases/paypal/capture`, { order_id: orderId });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["books"] });
      await queryClient.invalidateQueries({ queryKey: ["my-books"] });
      setParams({}, { replace: true });
    },
  });

  const { data: book, isLoading, error } = useQuery<Book>({
    queryKey: ["books", bookId],
    queryFn: async () => (await apiClient.get(`/books/${bookId}`)).data,
    enabled: Boolean(bookId),
  });

  const checkoutMutation = useMutation({
    mutationFn: async () => {
      if (gateway.data?.provider === "paypal") {
        return (await apiClient.post<{ checkout_url: string }>(`/books/${bookId}/purchases/paypal`)).data;
      }
      return (await apiClient.post<WompiCheckout>(`/books/${bookId}/purchases/wompi`)).data;
    },
    onSuccess: (checkout) => {
      if ("checkout_url" in checkout) {
        window.location.assign(checkout.checkout_url);
        return;
      }
      const params = new URLSearchParams({
        "public-key": checkout.public_key,
        currency: checkout.currency,
        "amount-in-cents": String(checkout.amount_in_cents),
        reference: checkout.reference,
        "redirect-url": window.location.href,
      });
      params.set("signature:integrity", checkout.integrity_signature);
      window.location.href = `${checkout.checkout_base_url}?${params.toString()}`;
    },
    onError: setCheckoutError,
  });

  if (isLoading) return <LoadingState label="Cargando libro…" />;
  if (error) return <ErrorState error={error} />;
  if (!book) return <EmptyState title="Libro no encontrado" />;

  return (
    <div className="space-y-4">
      <Breadcrumbs items={[{ label: "Libros", to: "/books" }, { label: book.title }]} />
      <div className="rounded-xl border border-brand-100 bg-white p-5">
        <h1 className="font-display text-2xl font-bold text-brand-900">{book.title}</h1>
        {book.author && <p className="mt-1 text-sm text-brand-600">{book.author}</p>}
        {book.description && <p className="mt-3 text-sm text-slate-700">{book.description}</p>}
        <p className="mt-4 text-lg font-semibold text-brand-900">{money(book.price)}</p>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          {book.owned ? (
            <Link
              to={`/books/${book.id}/read`}
              className="focus-ring rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
            >
              Leer ahora
            </Link>
          ) : orderId ? (
            <button type="button" disabled={capture.isPending} onClick={() => capture.mutate()}
              className="focus-ring rounded-lg bg-brand-600 px-4 py-2 font-medium text-white disabled:opacity-60">
              {capture.isPending ? "Confirmando…" : "Confirmar pago con PayPal"}
            </button>
          ) : (
            <button
              type="button"
              disabled={!configured || checkoutMutation.isPending}
              onClick={() => checkoutMutation.mutate()}
              title={
                configured
                  ? undefined
                  : "El pago en línea todavía no está disponible; pregunta en colecturía."
              }
              className="focus-ring rounded-md bg-accent-500 px-4 py-2 text-sm font-medium text-brand-900 hover:bg-accent-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {checkoutMutation.isPending ? "Redirigiendo…" : `Comprar con ${providerName}`}
            </button>
          )}
          {!book.owned && !orderId && gateway.isSuccess && !configured && (
            <p className="text-xs text-slate-500">
              Pago en línea próximamente. Mientras tanto, pregunta en colecturía para comprarlo en
              efectivo.
            </p>
          )}
        </div>
        {capture.isError && <ErrorState error={capture.error} />}
        {gateway.isError && !orderId && <ErrorState error={gateway.error} />}
        {Boolean(checkoutError) && <ErrorState error={checkoutError} />}
      </div>
    </div>
  );
}
