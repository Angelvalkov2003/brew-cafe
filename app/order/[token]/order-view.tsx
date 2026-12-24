"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatPlace, formatPrice, formatTime } from "@/lib/format";
import type { OrderStatus } from "@/lib/types";

const PART = { kitchen: "Храна", bar: "Напитки" };

function headline(order: OrderStatus) {
  if (order.cancelled) return "Поръчката е отказана";
  const done = order.parts.filter((p) => p.done).length;
  if (done === order.parts.length) return "Поръчката е готова";
  return done > 0 ? "Част от поръчката е готова" : "Приехме поръчката";
}

export function OrderView({ token, initial }: { token: string; initial: OrderStatus }) {
  const [order, setOrder] = useState(initial);
  const [offline, setOffline] = useState(false);
  const finished = order.cancelled || order.parts.every((p) => p.done);

  // Keeps checking after completion too, only slower: staff can undo a mistaken tap.
  useEffect(() => {
    const check = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch(`/api/orders/${token}`, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error();
        setOrder(await response.json());
        setOffline(false);
      } catch {
        setOffline(true);
      }
    };
    const timer = setInterval(check, finished ? 30_000 : 7_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [token, finished]);

  return (
    <main className="mx-auto max-w-xl px-4 pb-16">
      <p className="mt-4 text-center text-lg text-muted">Поръчка от {formatTime(order.created_at)}</p>
      <p className="heading text-center text-8xl leading-none">№ {order.order_no}</p>
      <h1 className="mt-3 text-center text-2xl font-bold" aria-live="polite">{headline(order)}</h1>
      <p className="mt-1 text-center text-lg">{formatPlace(order)}</p>
      {offline && <p role="status" className="mt-4 text-center text-danger">Няма връзка. Статусът ще се обнови сам.</p>}
      {order.cancelled && <p className="mt-4 text-center text-lg">Попитай на бара или се обади на 089 888 3828.</p>}

      {order.parts.map((part) => (
        <section key={part.station} className="mt-8">
          <div className="flex items-baseline justify-between border-b-2 border-olive pb-1">
            <h2 className="heading text-2xl">{PART[part.station]}</h2>
            {!order.cancelled && (
              <p className={`text-lg font-bold ${part.done ? "text-olive-light" : "text-muted"}`}>
                {part.done ? "Готово" : "Приготвя се"}
              </p>
            )}
          </div>
          <ul className="divide-y divide-line">
            {part.items.map((item) => (
              <li key={item.id} className="flex justify-between gap-4 py-3 text-lg">
                <div>
                  <span className="font-bold">{item.quantity} × {item.name}</span>
                  {item.option_name && `, ${item.option_name}`}
                  {item.note && <p className="text-base text-muted">{item.note}</p>}
                </div>
                <span className="tabular-nums">{item.unit_price_cents ? formatPrice(item.unit_price_cents * item.quantity) : "включено"}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}

      <p className="mt-6 flex justify-between border-t-2 border-olive pt-3 text-2xl font-bold">
        <span>Общо</span>
        <span className="tabular-nums">{formatPrice(order.total_cents)}</span>
      </p>
      <p className="mt-1 text-muted">Плаща се на място.</p>
      <Link href="/menu" className="btn-quiet mt-8 w-full">Поръчай още нещо</Link>
    </main>
  );
}
