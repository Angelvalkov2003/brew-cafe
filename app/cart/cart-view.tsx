"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Stepper } from "@/components/stepper";
import { cartCount, clearCart, forgetRequestId, getRequestId, priceCart, setNote, setQuantity, useCart } from "@/lib/cart";
import { formatPrice } from "@/lib/format";
import type { CreateOrderResult, MenuCategory, ScannedTable } from "@/lib/types";
import { LIMITS } from "@/lib/validation";

const MESSAGES: Record<string, string> = {
  not_accepting: "В момента не приемаме поръчки от сайта. Обади се на 089 888 3828 или попитай на бара.",
  unavailable: "Нещо от количката току-що свърши. Махни отбелязаното и опитай пак.",
  price_changed: "Цена в менюто се промени. Провери новата сума и поръчай отново.",
  age_required: "Потвърди, че имаш навършени 18 години.",
  too_many_items: `Една поръчка може да има най-много ${LIMITS.perOrder} броя.`,
  invalid_table: "Тази маса вече не се ползва. Избери къде да е поръчката.",
  table_expired: "Масата вече не е запомнена. Сканирай QR кода отново или избери къде да е поръчката.",
  too_many_orders: "Дойдоха много поръчки за кратко време. Количката ти е запазена. Опитай пак след няколко минути или поръчай на бара.",
  network: "Няма връзка. Количката ти е запазена, опитай пак.",
};
const FALLBACK = "Поръчката не мина. Опитай пак или попитай на бара.";

export function CartView({ menu, table }: { menu: MenuCategory[]; table: ScannedTable | null }) {
  const router = useRouter();
  const cart = useCart();
  const [chosen, setPlace] = useState<"table" | "text" | "bar">("table");
  const place = chosen === "table" && !table ? "text" : chosen;
  const [label, setLabel] = useState("");
  const [name, setName] = useState("");
  const [adult, setAdult] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [earlier, setEarlier] = useState<{ token: string; order_no: number } | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  if (!cart || sent) return <main className="p-10 text-center text-lg">Момент…</main>;
  if (cart.length === 0) {
    return (
      <main className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="heading text-3xl">Количката е празна</h1>
        <Link href="/menu" className="btn mt-6 w-full">Към менюто</Link>
      </main>
    );
  }

  const { lines, total, allAvailable, hasAlcohol } = priceCart(cart, menu);
  const count = cartCount(cart);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError(null);
    setEarlier(null);
    let result: CreateOrderResult;
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          request_id: getRequestId(),
          place:
            place === "table" && table
              ? { type: "table", table_id: table.id }
              : place === "bar"
                ? { type: "bar", name }
                : { type: "text", label },
          age_confirmed: hasAlcohol && adult,
          expected_total_cents: total,
          items: lines.map((l) => ({
            product_id: l.product_id,
            option_id: l.option_id,
            quantity: l.quantity,
            note: l.note.trim() || null,
          })),
        }),
      });
      result = response.status >= 500 ? { ok: false, error: "server" } : await response.json();
    } catch {
      result = { ok: false, error: "network" };
    }
    if (result.ok) {
      setSent(true);
      clearCart();
      router.replace(`/order/${result.token}`);
      return;
    }
    if (result.error === "already_sent" && result.token && result.order_no) {
      forgetRequestId();
      setEarlier({ token: result.token, order_no: result.order_no });
      return setSending(false);
    }
    setError(MESSAGES[result.error] ?? FALLBACK);
    setSending(false);
    if (["price_changed", "unavailable", "table_expired", "invalid_table"].includes(result.error)) router.refresh();
  }

  return (
    <main className="mx-auto max-w-3xl px-4 pb-16">
      <h1 className="heading mt-6 border-b-2 border-olive pb-1 text-3xl">Твоята поръчка</h1>
      <form onSubmit={submit}>
        <ul className="divide-y divide-line">
          {lines.map((line) => {
            const title = line.option_name ? `${line.name}, ${line.option_name}` : line.name;
            return (
              <li key={`${line.product_id}${line.option_id}`} className="py-4">
                <div className="flex items-center gap-4">
                  <div className="min-w-0 flex-1">
                    <h2 className="text-xl leading-tight font-bold">{line.name}</h2>
                    {line.option_name && <p className="text-muted">{line.option_name}</p>}
                    {line.price_cents === null ? (
                      <p className="font-semibold text-danger">Вече не е налично</p>
                    ) : (
                      <p className="text-lg font-bold text-olive-light">{formatPrice(line.price_cents * line.quantity)}</p>
                    )}
                  </div>
                  {line.price_cents === null ? (
                    <button type="button" className="btn-quiet px-4" aria-label={`Махни ${title}`} onClick={() => setQuantity(line.product_id, line.option_id, 0)}>
                      Махни
                    </button>
                  ) : (
                    <Stepper
                      label={title}
                      quantity={line.quantity}
                      max={line.quantity >= LIMITS.perLine || count >= LIMITS.perOrder}
                      onChange={(q) => setQuantity(line.product_id, line.option_id, q)}
                    />
                  )}
                </div>
                <input
                  className="field mt-3"
                  aria-label={`Бележка към ${title}`}
                  placeholder="Бележка, например без лук"
                  maxLength={LIMITS.note}
                  value={line.note}
                  onChange={(e) => setNote(line.product_id, line.option_id, e.target.value)}
                />
              </li>
            );
          })}
        </ul>

        <fieldset className="mt-6">
          <legend className="heading text-2xl">Къде да е поръчката?</legend>
          <div className="mt-3 grid gap-2">
            {([
              ...(table ? [["table", table.name] as const] : []),
              ["text", table ? "На друго място" : "Донесете ми я"] as const,
              ["bar", "Ще я взема от бара"] as const,
            ]).map(([value, text]) => (
              <label key={value} className="btn-quiet justify-start gap-3 has-checked:border-olive has-checked:bg-ink">
                <input type="radio" name="place" value={value} checked={place === value} onChange={() => setPlace(value)} className="size-5 accent-olive" />
                {text}
              </label>
            ))}
          </div>
          {place === "text" && (
            <label key="text" className="mt-4 block">
              <span className="text-lg font-semibold">Къде седиш?</span>
              <input className="field mt-1" required minLength={2} maxLength={LIMITS.place} placeholder="Например: маса 4 или на терасата до входа" value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
          )}
          {place === "bar" && (
            <label key="bar" className="mt-4 block">
              <span className="text-lg font-semibold">Име за поръчката</span>
              <input className="field mt-1" required minLength={2} maxLength={LIMITS.name} autoComplete="given-name" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          )}
        </fieldset>

        {hasAlcohol && (
          <label className="mt-5 flex cursor-pointer items-start gap-3 text-lg">
            <input type="checkbox" required checked={adult} onChange={(e) => setAdult(e.target.checked)} className="mt-1 size-5 shrink-0 accent-olive" />
            <span>Имам навършени 18 години. Може да поискаме документ при сервиране.</span>
          </label>
        )}

        <div className="mt-8 border-t-2 border-olive pt-4">
          <p className="flex justify-between text-2xl font-bold">
            <span>Общо</span>
            <span className="tabular-nums">{formatPrice(total)}</span>
          </p>
          <p className="mt-1 text-muted">Плаща се на място, в брой или с карта.</p>
          {earlier && (
            <div role="alert" className="mt-4 rounded-md border border-[#e0b030] p-3 text-lg">
              <p>Предишната ти поръчка № {earlier.order_no} е приета. Махни вече поръчаното оттук и изпрати само останалото.</p>
              <Link href={`/order/${earlier.token}`} className="inline-block py-2 font-semibold underline">Виж поръчка № {earlier.order_no}</Link>
            </div>
          )}
          {error && <p role="alert" className="mt-4 rounded-md border border-danger p-3 text-lg text-danger">{error}</p>}
          <button className="btn mt-4 w-full" disabled={sending || !allAvailable}>
            {sending ? "Изпращаме…" : "Поръчай"}
          </button>
          <Link href="/menu" className="mt-2 block py-3 text-center text-lg underline">Добави още от менюто</Link>
        </div>
      </form>
    </main>
  );
}
