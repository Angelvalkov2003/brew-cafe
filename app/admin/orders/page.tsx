import type { Metadata } from "next";
import Link from "next/link";
import { cancelOrder } from "../actions";
import { AutoRefresh } from "@/components/admin/auto-refresh";
import { ConfirmButton } from "@/components/admin/confirm-button";
import { formatDateTime, formatPlace, formatPrice } from "@/lib/format";
import { countOldOrders, getOrders } from "@/lib/server/orders";
import { requireStaff } from "@/lib/server/session";
import type { AdminOrder } from "@/lib/types";
import { Cleanup } from "./cleanup";

export const metadata: Metadata = { title: "Поръчки" };

const PAGE = 50;
const STATUS: Record<AdminOrder["status"], string> = {
  new: "Чака",
  partial: "Частично готова",
  done: "Изпълнена",
  cancelled: "Отказана",
};

type Search = Record<string, string | string[] | undefined>;

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireStaff("/admin/orders");
  const params = await searchParams;
  const get = (key: string) => (typeof params[key] === "string" ? params[key].trim() : "");
  const day = /^\d{4}-\d{2}-\d{2}$/.test(get("day")) && !isNaN(Date.parse(get("day"))) ? get("day") : "";
  const status = get("status") in STATUS ? get("status") : "";
  const search = get("search").slice(0, 80);
  const page = Math.min(Math.max(parseInt(get("page")) || 1, 1), 10_000);

  const [{ total, orders }, old] = await Promise.all([
    getOrders({ day: day || null, status: status || null, search: search || null, offset: (page - 1) * PAGE }),
    countOldOrders(),
  ]);
  const pageLink = (n: number) =>
    `/admin/orders?${new URLSearchParams({ day, status, search, page: String(n) })}`;

  return (
    <>
      <AutoRefresh seconds={15} />
      <h1 className="heading text-3xl">Поръчки</h1>
      <form className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_2fr_auto] sm:items-end">
        <label>
          <span className="font-semibold">Ден</span>
          <input type="date" name="day" defaultValue={day} className="field" />
        </label>
        <label>
          <span className="font-semibold">Статус</span>
          <select name="status" defaultValue={status} className="field">
            <option value="">Всички</option>
            {Object.entries(STATUS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="font-semibold">Номер, маса или име</span>
          <input type="search" name="search" defaultValue={search} maxLength={80} className="field" />
        </label>
        <button className="btn">Търси</button>
      </form>
      <p className="mt-3 text-muted">
        {total === 1 ? "1 поръчка" : `${total} поръчки`}. Денят започва в 06:00.{" "}
        {(day || status || search) && <Link href="/admin/orders" className="text-paper underline">Покажи всички</Link>}
      </p>

      <ul className="mt-4 divide-y divide-line border-y border-line">
        {orders.map((order) => (
          <li key={order.id} className="flex flex-wrap items-start gap-x-6 gap-y-3 py-4" data-testid={`order-${order.order_no}`}>
            <div className="w-36 shrink-0">
              <h2 className="heading text-3xl">№ {order.order_no}</h2>
              <p className="text-muted">{formatDateTime(order.created_at)}</p>
              <p className={`font-bold ${order.status === "cancelled" ? "text-danger" : order.status === "done" ? "text-muted" : "text-olive-light"}`}>
                {STATUS[order.status]}
              </p>
            </div>
            <div className="min-w-60 flex-1">
              <p className="text-xl font-bold break-words">
                {formatPlace(order)}
                {order.source === "staff" && <span className="ml-2 text-base font-normal text-muted">от персонала</span>}
              </p>
              <ul className="mt-1">
                {order.items.map((item) => (
                  <li key={item.id} className="text-lg">
                    {item.quantity} × {item.name}
                    {item.option_name && `, ${item.option_name}`}
                    <span className="text-muted"> · {item.station === "bar" ? "бар" : "кухня"} · {item.unit_price_cents ? formatPrice(item.unit_price_cents * item.quantity) : "включено"}</span>
                    {item.note && <span className="block text-[#e0b030]">{item.note}</span>}
                  </li>
                ))}
              </ul>
            </div>
            <div className="ml-auto text-right">
              <p className="text-xl font-bold tabular-nums">{formatPrice(order.total_cents)}</p>
              {order.status !== "cancelled" && (
                <ConfirmButton
                  label="Откажи"
                  title={`Отказ на поръчка № ${order.order_no}`}
                  text="Кухнята, барът и клиентът ще видят, че е отказана. Не може да се върне."
                  confirm="Откажи поръчката"
                  action={cancelOrder.bind(null, order.id)}
                  className="cursor-pointer py-2 text-lg text-danger underline"
                />
              )}
            </div>
          </li>
        ))}
      </ul>
      {orders.length === 0 && <p className="py-12 text-center text-xl text-muted">Няма такива поръчки.</p>}

      {total > PAGE && (
        <nav aria-label="Страници" className="mt-4 flex items-center justify-between text-lg">
          {page > 1 ? <Link href={pageLink(page - 1)} className="btn-quiet">По-нови</Link> : <span />}
          <span>Страница {page} от {Math.ceil(total / PAGE)}</span>
          {page * PAGE < total ? <Link href={pageLink(page + 1)} className="btn-quiet">По-стари</Link> : <span />}
        </nav>
      )}
      <Cleanup old={old} />
    </>
  );
}
