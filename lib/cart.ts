"use client";

import { useSyncExternalStore } from "react";
import type { MenuCategory, MenuProduct } from "./types";
import { LIMITS } from "./validation";

// The cart lives on the phone and stores no prices: those always come from the menu.
export type CartLine = {
  product_id: string;
  option_id: string | null;
  name: string;
  option_name: string | null;
  quantity: number;
  note: string;
};

const KEY = "brew-cart-v1";
const REQUEST_KEY = "brew-request-v1";
const EMPTY: CartLine[] = [];

let cached: { raw: string | null; lines: CartLine[] } = { raw: null, lines: EMPTY };
const listeners = new Set<() => void>();

function read(): CartLine[] {
  const raw = localStorage.getItem(KEY);
  if (raw !== cached.raw) {
    let lines = EMPTY;
    try {
      const parsed = JSON.parse(raw ?? "[]");
      if (Array.isArray(parsed)) lines = parsed;
    } catch {}
    cached = { raw, lines };
  }
  return cached.lines;
}

function write(lines: CartLine[]) {
  localStorage.setItem(KEY, JSON.stringify(lines));
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
}

/** Null until the browser has taken over from the server-rendered page. */
export const useCart = () =>
  useSyncExternalStore<CartLine[] | null>(subscribe, read, () => null);

const same = (a: CartLine, productId: string, optionId: string | null) =>
  a.product_id === productId && a.option_id === optionId;

export const cartCount = (lines: CartLine[]) => lines.reduce((n, l) => n + l.quantity, 0);

/** False when the order or the line is already at its limit. */
export function addToCart(product: MenuProduct, optionId: string | null) {
  const lines = read();
  if (cartCount(lines) >= LIMITS.perOrder) return false;
  const found = lines.find((l) => same(l, product.id, optionId));
  if (found) {
    if (found.quantity >= LIMITS.perLine) return false;
    setQuantity(product.id, optionId, found.quantity + 1);
    return true;
  }
  write([
    ...lines,
    {
      product_id: product.id,
      option_id: optionId,
      name: product.name,
      option_name: product.options.find((o) => o.id === optionId)?.name ?? null,
      quantity: 1,
      note: "",
    },
  ]);
  return true;
}

export function setQuantity(productId: string, optionId: string | null, quantity: number) {
  write(
    read()
      .map((l) => (same(l, productId, optionId) ? { ...l, quantity: Math.min(quantity, LIMITS.perLine) } : l))
      .filter((l) => l.quantity > 0),
  );
}

export function setNote(productId: string, optionId: string | null, note: string) {
  write(read().map((l) => (same(l, productId, optionId) ? { ...l, note } : l)));
}

export function clearCart() {
  localStorage.removeItem(REQUEST_KEY);
  write([]);
}

/** The next press of the button is a new order, not a retry. */
export const forgetRequestId = () => localStorage.removeItem(REQUEST_KEY);

export function newId() {
  // randomUUID is missing on plain http, such as a phone opening the dev server.
  return crypto.randomUUID?.() ?? "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16));
}

/** Stays the same until an order succeeds, so a retry can never order twice. */
export function getRequestId() {
  let id = localStorage.getItem(REQUEST_KEY);
  if (!id) {
    id = newId();
    localStorage.setItem(REQUEST_KEY, id);
  }
  return id;
}

/** Joins cart lines with the current menu. A null price means it cannot be ordered now. */
export function priceCart(lines: CartLine[], menu: MenuCategory[]) {
  const products = new Map(menu.flatMap((c) => c.products).map((p) => [p.id, p]));
  const priced = lines.map((line) => {
    const product = products.get(line.product_id);
    const option = product?.options.find((o) => o.id === line.option_id);
    const sellable =
      product?.available && (product.options.length ? option?.available : line.option_id === null);
    return {
      ...line,
      price_cents: sellable ? (option ?? product).price_cents : null,
      alcohol: product?.contains_alcohol ?? false,
    };
  });
  return {
    lines: priced,
    total: priced.reduce((sum, l) => sum + (l.price_cents ?? 0) * l.quantity, 0),
    allAvailable: priced.every((l) => l.price_cents !== null),
    hasAlcohol: priced.some((l) => l.alcohol),
  };
}
