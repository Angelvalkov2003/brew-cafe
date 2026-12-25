"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CartIcon } from "@/components/cart-icon";
import { OptionDialog } from "@/components/option-dialog";
import { Stepper } from "@/components/stepper";
import { addToCart, cartCount, priceCart, setQuantity, useCart } from "@/lib/cart";
import { isSellable, priceFrom, tinderDeck } from "@/lib/deck";
import { CART_TARGET, flyToCart } from "@/lib/fly-to-cart";
import { formatPrice } from "@/lib/format";
import { imageUrl } from "@/lib/image-url";
import type { MenuCategory, MenuProduct } from "@/lib/types";
import { LIMITS } from "@/lib/validation";

export function MenuView({ menu }: { menu: MenuCategory[] }) {
  const cart = useCart() ?? [];
  const count = cartCount(cart);
  const [choosing, setChoosing] = useState<{ product: MenuProduct; from: Element } | null>(null);

  return (
    <>
      <CategoryNav menu={menu} />
      <main className="mx-auto max-w-3xl px-4 pb-32">
        <h1 className="sr-only">Меню</h1>
        {tinderDeck(menu).length > 0 && (
          <Link href="/tinder" className="btn mt-6 w-full">Не знаеш какво да избереш? TinderFood</Link>
        )}
        {menu.length === 0 && <p className="py-16 text-center text-lg">Менюто се подготвя.</p>}
        {menu.map((category) => (
          <section key={category.id} id={category.id} aria-labelledby={`h-${category.id}`} className="pt-10">
            <h2 id={`h-${category.id}`} className="heading border-b-2 border-olive pb-1 text-3xl text-balance">
              {category.name}
            </h2>
            <ul className="divide-y divide-line">
              {category.products.map((product) => (
                <ProductRow
                  key={product.id}
                  product={product}
                  inCart={cart.filter((l) => l.product_id === product.id).reduce((n, l) => n + l.quantity, 0)}
                  full={count >= LIMITS.perOrder}
                  onChoose={(from) => setChoosing({ product, from })}
                />
              ))}
            </ul>
          </section>
        ))}
      </main>
      {choosing && (
        <OptionDialog
          product={choosing.product}
          onChoose={(id) => addToCart(choosing.product, id) && flyToCart(choosing.from)}
          onClose={() => setChoosing(null)}
        />
      )}
      {count > 0 && (
        <div className="cart-bar fixed inset-x-0 bottom-0 bg-gradient-to-t from-ink via-ink/90 px-4 pt-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Link href="/cart" className="btn mx-auto flex w-full max-w-3xl justify-between" {...CART_TARGET}>
            <span className="flex items-center gap-3"><CartIcon />Количка ({count})</span>
            <span className="tabular-nums">{formatPrice(priceCart(cart, menu).total)}</span>
          </Link>
        </div>
      )}
    </>
  );
}

function CategoryNav({ menu }: { menu: MenuCategory[] }) {
  const [active, setActive] = useState(menu[0]?.id);
  const strip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find((e) => e.isIntersecting);
        if (visible) setActive(visible.target.id);
      },
      { rootMargin: "-25% 0px -70% 0px" },
    );
    menu.forEach((c) => {
      const section = document.getElementById(c.id);
      if (section) observer.observe(section);
    });
    return () => observer.disconnect();
  }, [menu]);

  // Scroll only the strip: scrollIntoView would also interrupt the page's own scroll.
  useEffect(() => {
    const link = strip.current?.querySelector<HTMLElement>("[aria-current]");
    if (link && strip.current) {
      strip.current.scrollTo({ left: link.offsetLeft - (strip.current.clientWidth - link.offsetWidth) / 2 });
    }
  }, [active]);

  return (
    <nav aria-label="Категории" className="sticky top-0 z-10 border-b border-line bg-ink/95">
      <div ref={strip} className="relative mx-auto flex max-w-3xl gap-1 overflow-x-auto px-3 [scrollbar-width:none]">
        {menu.map((c) => (
          <a
            key={c.id}
            href={`#${c.id}`}
            aria-current={active === c.id || undefined}
            className="shrink-0 border-b-3 border-transparent px-3 py-3.5 text-lg font-semibold text-muted hover:text-paper aria-[current]:border-olive aria-[current]:text-paper"
          >
            {c.name}
          </a>
        ))}
      </div>
    </nav>
  );
}

function ProductRow(props: { product: MenuProduct; inCart: number; full: boolean; onChoose: (from: Element) => void }) {
  const { product, inCart, full, onChoose } = props;
  const { from, varies } = priceFrom(product);
  const sellable = isSellable(product);
  // Stays while the button inside becomes a counter, so the animation has something to hold on to.
  const control = useRef<HTMLDivElement>(null);

  return (
    <li className={`flex items-center gap-4 py-4 ${sellable ? "" : "opacity-60"}`}>
      {product.image_path && (
        <Image src={imageUrl(product.image_path)} alt="" width={88} height={88} className="size-22 shrink-0 self-start rounded-md object-cover" />
      )}
      <div className="min-w-0 flex-1">
        <h3 className="text-xl leading-tight font-bold">{product.name}</h3>
        {product.description && <p className="mt-1 text-muted">{product.description}</p>}
        {product.options.length > 0 && <p className="mt-1 text-muted">{product.options.map((o) => o.name).join(", ")}</p>}
        {product.allergens && <p className="mt-1 text-sm text-muted">Алергени: {product.allergens}</p>}
        <p className="mt-1 text-lg">
          <span className="font-bold text-olive-light">{varies && "от "}{formatPrice(from)}</span>
          {product.amount && <span className="ml-3 text-muted">{product.amount}</span>}
        </p>
      </div>
      <div ref={control} className="shrink-0 rounded-md">
      {!sellable ? (
        <span className="font-semibold">Изчерпано</span>
      ) : product.options.length ? (
        <button type="button" className="btn-quiet shrink-0 px-4" onClick={() => control.current && onChoose(control.current)} disabled={full} aria-label={`Избери ${product.name}`}>
          Избери{inCart > 0 && ` (${inCart})`}
        </button>
      ) : inCart > 0 ? (
        <Stepper
          label={product.name}
          quantity={inCart}
          max={full || inCart >= LIMITS.perLine}
          onChange={(q) => {
            setQuantity(product.id, null, q);
            if (q > inCart) flyToCart(control.current);
          }}
        />
      ) : (
        <button type="button" className="btn shrink-0 px-4" onClick={() => addToCart(product, null) && flyToCart(control.current)} disabled={full} aria-label={`Добави ${product.name}`}>
          Добави
        </button>
      )}
      </div>
    </li>
  );
}
