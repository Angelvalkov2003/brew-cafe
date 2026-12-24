import type { PlaceType } from "./types";

const euro = new Intl.NumberFormat("bg-BG", { style: "currency", currency: "EUR" });
const clock = new Intl.DateTimeFormat("bg-BG", {
  timeZone: "Europe/Sofia",
  hour: "2-digit",
  minute: "2-digit",
});

export const formatPrice = (cents: number) => euro.format(cents / 100);
export const formatTime = (iso: string) => clock.format(new Date(iso));

export function formatPlace(order: {
  place_type: PlaceType;
  place_label: string | null;
  customer_name: string | null;
}) {
  if (order.place_type === "bar") return `Взема от бара: ${order.customer_name ?? ""}`;
  return order.place_label ?? "";
}

const dateTime = new Intl.DateTimeFormat("bg-BG", {
  timeZone: "Europe/Sofia",
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});
export const formatDateTime = (iso: string) => dateTime.format(new Date(iso));

/** "3,80", "3.8" or "4" to cents; null when it is not a price. */
export function parsePrice(text: string) {
  const match = /^(\d{1,4})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : null;
}

export const priceInput = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
