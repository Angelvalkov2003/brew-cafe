"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Stepper } from "@/components/stepper";
import { cartCount, newId, priceCart, type CartLine } from "@/lib/cart";
import { formatPrice } from "@/lib/format";
import type { CreateOrderResult, MenuCategory, MenuOption, MenuProduct, ScannedTable } from "@/lib/types";
import { LIMITS } from "@/lib/validation";

type Choice = { p: MenuProduct; option: MenuOption | null; price: number };

const lineKey = (l: { product_id: string; option_id: string | null }) => `${l.product_id}${l.option_id}`;

export function StaffOrder({ menu, tables }: { menu: MenuCategory[]; tables: ScannedTable[] }) {
  const router = useRouter();
  const [lines, setLines] = useState<CartLine[]>([]);
  const [filter, setFilter] = useState("");
  const [type, setType] = useState<"table" | "text" | "bar">(tables.length ? "table" : "text");
  const [tableId, setTableId] = useState("");
  const [where, setWhere] = useState("");
  const [requestId, setRequestId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [sending, setSending] = useState(false);

  const cart = priceCart(lines, menu);
  const count = cartCount(lines);
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const choices = menu
    .flatMap((c) => c.products)
    .filter((p) => p.available)
    .flatMap((p): Choice[] =>
      p.options.length
        ? p.options.filter((o) => o.available).map((o) => ({ p, option: o, price: o.price_cents }))
        : [{ p, option: null, price: p.price_cents }],
    )
    .map((c) => ({ ...c, title: [c.p.name, c.option?.name].filter(Boolean).join(", ") }))
    .filter((c) => words.every((w) => c.title.toLowerCase().includes(w)));

  const change = (key: string, patch: Partial<CartLine>) =>
    setLines((all) => all.map((l) => (lineKey(l) === key ? { ...l, ...patch } : l)).filter((l) => l.quantity > 0));

  function add(choice: (typeof choices)[number]) {
    setMessage(null);
    const key = lineKey({ product_id: choice.p.id, option_id: choice.option?.id ?? null });
    const found = lines.find((l) => lineKey(l) === key);
    if (found) return change(key, { quantity: Math.min(found.quantity + 1, LIMITS.perLine) });
    setLines([...lines, {
      product_id: choice.p.id, option_id: choice.option?.id ?? null, name: choice.p.name,
      option_name: choice.option?.name ?? null, quantity: 1, note: "",
    }]);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    const id = requestId ?? newId();
    setRequestId(id);
    setSending(true);
    setMessage(null);
    let result: CreateOrderResult;
    try {
      const response = await fetch("/api/staff/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          request_id: id,
          place:
            type === "table" ? { type, table_id: tableId } : type === "text" ? { type, label: where } : { type, name: where },
          items: lines.map((l) => ({
            product_id: l.product_id, option_id: l.option_id, quantity: l.quantity, note: l.note.trim() || null,
          })),
        }),
      });
      if (response.status === 401) return window.location.assign("/login?next=/admin/orders/new");
      result = response.status >= 500 ? { ok: false, error: "server" } : await response.json();
    } catch {
      result = { ok: false, error: "network" };
    }
    setSending(false);
    if (result.ok) {
      setLines([]);
      setWhere("");
      setTableId("");
      setFilter("");
      setRequestId(null);
      setMessage({ text: `Поръчка № ${result.order_no} е изпратена.`, bad: false });
    } else if (result.error === "already_sent") {
      setRequestId(null);
      setMessage({ text: `Предишното изпращане е минало като № ${result.order_no}. Махни вече поръчаното и изпрати останалото.`, bad: true });
    } else if (result.error === "invalid_table") {
      setMessage({ text: "Тази маса е изключена. Избери друга.", bad: true });
      setTableId("");
      router.refresh();
    } else if (result.error === "unavailable") {
      setMessage({ text: "Нещо от поръчката вече не е налично. Махни отбелязаното.", bad: true });
      router.refresh();
    } else {
      setMessage({ text: "Поръчката не се изпрати. Опитай пак, няма да се удвои.", bad: true });
    }
  }

  return (
    <div className="grid gap-8 md:grid-cols-2">
      <section>
        <h1 className="heading text-3xl">Нова поръчка</h1>
        <input type="search" className="field mt-4" placeholder="Търси продукт" aria-label="Търси продукт" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <ul className="mt-2 max-h-[45dvh] divide-y divide-line overflow-y-auto md:max-h-[70dvh]">
          {choices.map((c) => (
            <li key={`${c.p.id}${c.option?.id}`}>
              <button type="button" disabled={count >= LIMITS.perOrder} onClick={() => add(c)} className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 py-2 text-left text-lg hover:text-olive-light disabled:opacity-50">
                <span>{c.title} {c.p.amount && <span className="text-muted">{c.p.amount}</span>}</span>
                <span className="shrink-0 tabular-nums">{formatPrice(c.price)}</span>
              </button>
            </li>
          ))}
          {choices.length === 0 && <li className="py-6 text-lg text-muted">Няма такъв продукт.</li>}
        </ul>
      </section>

      <form onSubmit={submit}>
        <h2 className="heading text-2xl">Избрано</h2>
        {lines.length === 0 && <p className="mt-3 text-lg text-muted">Избери продукти от списъка.</p>}
        <ul className="divide-y divide-line">
          {cart.lines.map((line) => {
            const key = lineKey(line);
            const title = [line.name, line.option_name].filter(Boolean).join(", ");
            return (
              <li key={key} className="py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="text-lg">
                    <p className="font-bold">{title}</p>
                    {line.price_cents === null ? (
                      <p className="text-danger">Вече не е налично</p>
                    ) : (
                      <p className="text-olive-light">{formatPrice(line.price_cents * line.quantity)}</p>
                    )}
                  </div>
                  <Stepper label={title} quantity={line.quantity} max={line.quantity >= LIMITS.perLine || count >= LIMITS.perOrder} onChange={(quantity) => change(key, { quantity })} />
                </div>
                <input className="field mt-2" aria-label={`Бележка към ${title}`} placeholder="Бележка" maxLength={LIMITS.note} value={line.note} onChange={(e) => change(key, { note: e.target.value })} />
              </li>
            );
          })}
        </ul>
        <fieldset className="mt-4">
          <legend className="text-lg font-semibold">Къде е поръчката?</legend>
          <div className="mt-1 flex flex-wrap gap-x-6 text-lg">
            {([
              ...(tables.length ? [["table", "Маса"] as const] : []),
              ["text", "Друго място"] as const,
              ["bar", "Взема от бара"] as const,
            ]).map(([value, label]) => (
              <label key={value} className="flex min-h-12 cursor-pointer items-center gap-2">
                <input type="radio" name="type" checked={type === value} onChange={() => setType(value)} className="size-5 accent-olive" />
                {label}
              </label>
            ))}
          </div>
          {type === "table" ? (
            <select className="field" required aria-label="Коя маса" value={tableId} onChange={(e) => setTableId(e.target.value)}>
              <option value="">Избери маса</option>
              {tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          ) : (
          <input className="field" required minLength={2} maxLength={type === "text" ? LIMITS.place : LIMITS.name} aria-label={type === "text" ? "Място" : "Име"} placeholder={type === "text" ? "Например: на бара до касата" : "Име"} value={where} onChange={(e) => setWhere(e.target.value)} />
          )}
        </fieldset>
        {message && <p role={message.bad ? "alert" : "status"} className={`mt-4 text-lg font-semibold ${message.bad ? "text-danger" : "text-olive-light"}`}>{message.text}</p>}
        <button className="btn mt-4 flex w-full justify-between" disabled={sending || !lines.length || !cart.allAvailable}>
          <span>{sending ? "Изпращаме…" : "Изпрати"}</span>
          <span className="tabular-nums">{formatPrice(cart.total)}</span>
        </button>
      </form>
    </div>
  );
}
