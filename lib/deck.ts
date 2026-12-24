import type { MenuCategory, MenuProduct } from "./types";

export const isSellable = (p: MenuProduct) =>
  p.available && (!p.options.length || p.options.some((o) => o.available));

/** Lowest price, and whether other options cost more. */
export function priceFrom(p: MenuProduct) {
  const prices = p.options.map((o) => o.price_cents);
  const from = prices.length ? Math.min(...prices) : p.price_cents;
  return { from, varies: prices.some((price) => price !== from) };
}

/** Combos that can be ordered now and have a photo. */
export const comboDeck = (menu: MenuCategory[]) =>
  menu.flatMap((c) => c.products).filter((p) => p.combo && p.image_path && isSellable(p));

/** TinderFood shows promoted products that can be ordered now and have a photo. */
export const tinderDeck = (menu: MenuCategory[]) =>
  menu.flatMap((c) => c.products).filter((p) => p.promoted && p.image_path && isSellable(p));
