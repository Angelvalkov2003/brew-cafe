"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { logout } from "@/app/login/actions";
import { formatPlace, formatTime } from "@/lib/format";
import { listen } from "@/lib/live";
import type { LiveConfig, Station, StationCard, StationOrders } from "@/lib/types";
import { useShift } from "@/lib/use-shift";

// Checks go on even with live signals, in case one gets lost.
const POLL_MS = 5_000;
const POLL_LIVE_MS = 20_000;
/** However many signals arrive, the list is loaded at most this often. */
const SIGNAL_GAP_MS = 1_000;
const TITLE = { kitchen: "Кухня", bar: "Бар" };

const minutesSince = (card: StationCard, now: string) =>
  Math.max(0, Math.floor((Date.parse(now) - Date.parse(card.created_at)) / 60_000));

/** A cancelled order counts as something new to notice. */
const noticeKey = (card: StationCard) => (card.cancelled ? `${card.order_id}:cancelled` : card.order_id);
const noticeKeys = (orders: StationOrders) => [...orders.open, ...orders.done].map(noticeKey);

type Props = { station: Station; initial: StationOrders; live: LiveConfig | null };

export function StationScreen({ station, initial, live }: Props) {
  const [orders, setOrders] = useState(initial);
  const [tab, setTab] = useState<"open" | "done">("open");
  const [offline, setOffline] = useState(false);
  const [saving, setSaving] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  // A list requested before a tap was saved would bring the old state back.
  const version = useRef(0);
  // Checks can overlap; a slow old reply must not replace a newer one.
  const asked = useRef(0);
  const applied = useRef(0);
  const seen = useRef<Set<string> | null>(null);
  const failures = useRef(0);
  const { sound, awake, start, play } = useShift();

  function notice(fresh: StationOrders) {
    const known = (seen.current ??= new Set(noticeKeys(initial)));
    const news = fresh.open.filter((card) => !known.has(noticeKey(card)));
    noticeKeys(fresh).forEach((key) => known.add(key));
    if (news.some((card) => !card.cancelled)) play("new");
    else if (news.length) play("cancelled");
  }

  async function load() {
    const started = version.current;
    const number = ++asked.current;
    try {
      const response = await fetch(`/api/staff/orders?station=${station}`, { signal: AbortSignal.timeout(8000) });
      if (response.status === 401) return window.location.assign(`/login?next=/${station}`);
      if (!response.ok) throw new Error();
      const fresh: StationOrders = await response.json();
      if (number < applied.current) return;
      applied.current = number;
      if (started === version.current) {
        notice(fresh);
        setOrders(fresh);
      }
      failures.current = 0;
      setOffline(false);
    } catch {
      if (number < applied.current) return;
      setOffline(true);
      // One failure may be a hiccup; two in a row deserve attention.
      if (++failures.current === 2) play("lost");
    }
  }

  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let connected = false;
    const plan = () => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(loop, connected && !failures.current ? POLL_LIVE_MS : POLL_MS);
    };
    const loop = async () => {
      await loadRef.current();
      plan();
    };
    plan();

    let waiting: ReturnType<typeof setTimeout> | undefined;
    let lastSignal = 0;
    const signal = () => {
      waiting ??= setTimeout(() => {
        waiting = undefined;
        lastSignal = Date.now();
        void loop();
      }, Math.max(0, lastSignal + SIGNAL_GAP_MS - Date.now()));
    };
    const stopListening =
      live &&
      listen(live, signal, (now) => {
        // Whatever happened while disconnected is picked up at once.
        if (now && !connected) signal();
        connected = now;
        if (!now) plan();
      });
    const wake = () => {
      if (!document.hidden) void loadRef.current();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(waiting);
      stopListening?.();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [live]);

  async function mark(card: StationCard, action: "done" | "undo" | "dismiss") {
    version.current++;
    setError(null);
    setSaving((ids) => [...ids, card.order_id]);
    try {
      const response = await fetch("/api/staff/orders/part", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ order_id: card.order_id, station, action }),
      });
      if (response.status === 401) return window.location.assign(`/login?next=/${station}`);
      if (!response.ok) throw new Error();
    } catch {
      setError(`Поръчка № ${card.order_no} не се записа. Натисни отново.`);
    }
    version.current++;
    await load();
    setSaving((ids) => ids.filter((id) => id !== card.order_id));
  }

  const cards = orders[tab];
  return (
    <div className="min-h-dvh bg-ink">
      <header className="sticky top-0 z-10 border-b border-line bg-panel">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2">
          <h1 className="heading text-3xl">{TITLE[station]}</h1>
          <div className="flex gap-2" role="group" aria-label="Кои поръчки">
            {([["open", `Чакащи (${orders.open.length})`], ["done", "Изпълнени"]] as const).map(([value, text]) => (
              <button
                key={value}
                type="button"
                aria-pressed={tab === value}
                onClick={() => setTab(value)}
                className="min-h-12 cursor-pointer border-b-3 border-transparent px-3 text-xl font-bold text-muted aria-pressed:border-olive aria-pressed:text-paper"
              >
                {text}
              </button>
            ))}
          </div>
          <nav className="ml-auto flex items-center gap-5 text-lg">
            {sound && <button type="button" onClick={() => play("new")} className="cursor-pointer py-3 underline">Пробен звук</button>}
            <Link href="/admin/orders" className="py-3 underline">Админ</Link>
            <Link href={station === "kitchen" ? "/bar" : "/kitchen"} className="py-3 underline">
              {station === "kitchen" ? TITLE.bar : TITLE.kitchen}
            </Link>
            <form action={logout}>
              <button className="cursor-pointer py-3 underline">Изход</button>
            </form>
          </nav>
        </div>
        {!sound && (
          <button type="button" onClick={start} className="flex min-h-16 w-full cursor-pointer flex-wrap items-center justify-center gap-x-4 bg-olive px-4 py-2 text-ink hover:bg-olive-light">
            <span className="text-2xl font-extrabold">Започни смяна</span>
            <span className="text-lg font-semibold">Включва звука за нови поръчки</span>
          </button>
        )}
        {sound && !awake && (
          <p className="border-t border-line px-4 py-2 text-lg text-[#e0b030]">Екранът може да заспи. Изключи автоматичното заключване от настройките на устройството.</p>
        )}
        {offline && (
          <p role="alert" className="bg-danger px-4 py-3 text-xl font-bold text-ink">
            Няма връзка. Нови поръчки може да не се виждат. Опитваме отново.
          </p>
        )}
        {error && <p role="alert" className="border-t border-danger px-4 py-3 text-xl font-bold text-danger">{error}</p>}
      </header>

      <main className="p-4">
        {cards.length === 0 && (
          <p className="py-24 text-center text-2xl text-muted">
            {tab === "open" ? "Няма чакащи поръчки." : "Още няма изпълнени поръчки."}
          </p>
        )}
        <ul className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((card) => (
            <OrderCard
              key={card.order_id}
              card={card}
              now={orders.now}
              saving={saving.includes(card.order_id)}
              onMark={() => mark(card, card.cancelled ? "dismiss" : tab === "open" ? "done" : "undo")}
            />
          ))}
        </ul>
      </main>
    </div>
  );
}

function OrderCard(props: { card: StationCard; now: string; saving: boolean; onMark: () => void }) {
  const { card, now, saving, onMark } = props;
  const minutes = minutesSince(card, now);
  const waiting = !card.done_at;
  const tone = card.cancelled ? "border-danger" : !waiting || minutes < 10 ? "border-line" : minutes < 20 ? "border-[#e0b030]" : "border-danger";
  const timeTone = !waiting || minutes < 10 ? "" : minutes < 20 ? "text-[#e0b030]" : "text-danger";

  return (
    <li className={`rounded-lg border-2 bg-panel p-4 ${tone}`} data-testid={`order-${card.order_no}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="heading text-4xl">№ {card.order_no}</h2>
        <p className={`text-xl font-bold ${timeTone}`}>
          {card.done_at ? `Готова в ${formatTime(card.done_at)}` : minutes < 1 ? "Сега" : `Преди ${minutes} мин`}
        </p>
      </div>
      {card.cancelled && <p className="mt-2 rounded-md bg-danger px-3 py-2 text-center text-2xl font-extrabold text-ink">ОТКАЗАНА</p>}
      <p className="mt-1 text-2xl font-bold break-words text-olive-light">{formatPlace(card)}</p>
      <ul className="mt-3 divide-y divide-line border-t border-line">
        {card.items.map((item) => (
          <li key={item.id} className="flex gap-3 py-3 text-2xl leading-tight">
            <span className="shrink-0 font-extrabold tabular-nums">{item.quantity} ×</span>
            <div className="min-w-0">
              <span className="font-bold">{item.name}</span>
              {item.option_name && <span>, {item.option_name}</span>}
              {item.amount && <span className="ml-2 text-lg text-muted">{item.amount}</span>}
              {item.note && <p className="mt-1 text-xl font-semibold break-words text-[#e0b030]">{item.note}</p>}
            </div>
          </li>
        ))}
      </ul>
      <button type="button" disabled={saving} onClick={onMark} className={`${waiting && !card.cancelled ? "btn" : "btn-quiet"} mt-2 min-h-16 w-full text-2xl`}>
        {saving ? "Записваме…" : card.cancelled ? "Видях, махни я" : waiting ? "Изпълнена" : "Върни в чакащи"}
      </button>
    </li>
  );
}
