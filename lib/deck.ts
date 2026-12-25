import type { MenuCategory, MenuProduct } from "./types";

export const isSellable = (p: MenuProduct) =>
  p.available && (!p.options.length || p.options.some((o) => o.available));

/** Lowest price, and whether other options cost more. */
export function priceFrom(p: MenuProduct) {
  const prices = p.options.map((o) => o.price_cents);
  const from = prices.length ? Math.min(...prices) : p.price_cents;
  return { from, varies: prices.some((price) => price !== from) };
}

/** The cards for swiping: combos first, then the promoted products. Only what has a photo and can be ordered now. */
export function swipeDeck(menu: MenuCategory[]) {
  const shown = menu.flatMap((c) => c.products).filter((p) => p.image_path && isSellable(p));
  return [...shown.filter((p) => p.combo), ...shown.filter((p) => !p.combo && p.promoted)];
}
