"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { CartIcon } from "@/components/cart-icon";
import { OptionDialog } from "@/components/option-dialog";
import { addToCart, cartCount, setQuantity, useCart } from "@/lib/cart";
import { priceFrom } from "@/lib/deck";
import { CART_TARGET, flyToCart } from "@/lib/fly-to-cart";
import { formatPrice } from "@/lib/format";
import { imageUrl } from "@/lib/image-url";
import type { MenuProduct } from "@/lib/types";

type Choice = { product: MenuProduct; wanted: boolean; optionId: string | null };

/** Touches this close to the side belong to the phone's own "back" gesture. */
const EDGE = 28;
const DISTANCE = 90;
const FLICK_DISTANCE = 30;
const FLICK_SPEED = 0.5; // px per ms

/** The demonstration on arrival: how far the card leans and how long it takes. */
const DEMO_LEAN = 72;
const DEMO_WAIT = 350;
const DEMO_TIME = 3600;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Deck({ title, products }: { title: string; products: MenuProduct[] }) {
  // Kept as it was on arrival, so a change in the admin never moves the cards mid-swipe.
  const [deck] = useState(products);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [choosing, setChoosing] = useState<MenuProduct | null>(null);
  const [full, setFull] = useState(false);
  const [demo, setDemo] = useState(products.length > 0);
  const demoFrame = useRef(0);
  const cart = useCart() ?? [];
  const count = cartCount(cart);
  const card = useRef<HTMLElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; dx: number; lastX: number; lastT: number; speed: number } | null>(null);
  const leaving = useRef(false);
  const wantButton = useRef<HTMLButtonElement>(null);

  const product = deck[choices.length];
  const next = deck[choices.length + 1];

  function move(dx: number) {
    if (!card.current) return;
    card.current.style.transform = dx ? `translateX(${dx}px) rotate(${dx / 25}deg)` : "";
    card.current.style.setProperty("--want", String(Math.min(1, Math.max(0, dx / DISTANCE))));
    card.current.style.setProperty("--skip", String(Math.min(1, Math.max(0, -dx / DISTANCE))));
  }

  /** The first touch, key or button ends the demonstration. */
  function endDemo() {
    if (!demo) return;
    cancelAnimationFrame(demoFrame.current);
    setDemo(false);
    springBack();
  }

  // Leans the first card left and right, with a finger on it, to show that it can be swiped.
  const showDemo = useEffectEvent((t: number) => {
    if (reducedMotion()) return;
    const u = Math.min(1, Math.max(0, (t - DEMO_WAIT) / DEMO_TIME));
    // Squared, so it also starts, turns and stops softly.
    move((u < 0.5 ? -1 : 1) * DEMO_LEAN * Math.sin(2 * Math.PI * u) ** 2);
  });
  useEffect(() => {
    if (!demo) return;
    let last = performance.now();
    let t = 0;
    const step = (now: number) => {
      // Waits for the loading screen, and never skips ahead on a busy phone.
      if (!document.querySelector(".loader")) t += Math.min(Math.max(now - last, 0), 34);
      last = now;
      showDemo(t);
      if (t < DEMO_WAIT + DEMO_TIME) demoFrame.current = requestAnimationFrame(step);
      else setDemo(false);
    };
    demoFrame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(demoFrame.current);
  }, [demo]);

  function springBack() {
    const from = card.current?.style.transform;
    move(0);
    if (from && !reducedMotion()) {
      card.current?.animate([{ transform: from }, { transform: "none" }], { duration: 200, easing: "ease-out" });
    }
  }

  async function finish(wanted: boolean, optionId: string | null) {
    if (!product || leaving.current) return;
    if (wanted && !addToCart(product, optionId)) {
      setFull(true);
      return springBack();
    }
    if (wanted) flyToCart(wantButton.current);
    leaving.current = true;
    setFull(false);
    move(wanted ? DISTANCE : -DISTANCE);
    if (card.current && !reducedMotion()) {
      const x = (wanted ? 1 : -1) * (window.innerWidth / 2 + card.current.offsetWidth);
      const flight = card.current.animate(
        { transform: `translateX(${x}px) rotate(${wanted ? 20 : -20}deg)` },
        { duration: 260, easing: "ease-in", fill: "forwards" },
      );
      // Rejected only when the page is left mid-flight.
      await flight.finished.catch(() => {});
    }
    leaving.current = false;
    setChoices((c) => [...c, { product, wanted, optionId }]);
  }

  function decide(wanted: boolean) {
    if (!product || leaving.current || choosing) return;
    endDemo();
    if (wanted && product.options.length) {
      springBack();
      setChoosing(product);
    } else {
      finish(wanted, null);
    }
  }

  function undo() {
    const last = choices.at(-1);
    if (!last || leaving.current || choosing) return;
    if (last.wanted) {
      const line = cart.find((l) => l.product_id === last.product.id && l.option_id === last.optionId);
      if (line) setQuantity(line.product_id, line.option_id, line.quantity - 1);
    }
    setFull(false);
    setChoices(choices.slice(0, -1));
  }

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === "ArrowRight") decide(true);
    else if (e.key === "ArrowLeft") decide(false);
    else if (e.key === "Backspace") undo();
  });
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  function release(e: React.PointerEvent, cancelled: boolean) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    // A finger that stopped before lifting is not a flick.
    const speed = e.timeStamp - d.lastT > 80 ? 0 : d.speed;
    const far = Math.abs(d.dx) >= DISTANCE;
    const flick = Math.abs(d.dx) >= FLICK_DISTANCE && Math.abs(speed) >= FLICK_SPEED && speed > 0 === d.dx > 0;
    if (!cancelled && (far || flick)) decide(d.dx > 0);
    else springBack();
  }

  if (!deck.length) {
    return (
      <main className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="heading text-3xl">{title}</h1>
        <p className="mt-2 text-lg">В момента няма избрани предложения.</p>
        <Link href="/menu" className="btn mt-6 w-full">Към менюто</Link>
      </main>
    );
  }

  const undoButton = (
    <button type="button" className="btn-quiet px-4" onClick={undo} disabled={!choices.length}>Върни</button>
  );

  if (!product) {
    const wanted = choices.filter((c) => c.wanted);
    return (
      <main className="mx-auto w-full max-w-md flex-1 overflow-y-auto px-4 py-6">
        <h1 className="heading text-3xl">{wanted.length ? "Твоят избор" : "Нищо не ти хареса?"}</h1>
        {wanted.length ? (
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {wanted.map(({ product: p, optionId }) => {
              const option = p.options.find((o) => o.id === optionId);
              return (
                <li key={p.id} className="flex items-center gap-4 py-3 text-lg">
                  <Image src={imageUrl(p.image_path!)} alt="" width={56} height={56} className="size-14 rounded-md object-cover" />
                  <span className="min-w-0 flex-1 font-semibold">{p.name}{option && `, ${option.name}`}</span>
                  <span className="text-olive-light">{formatPrice((option ?? p).price_cents)}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-lg">В менюто има още много.</p>
        )}
        <div className="mt-6 grid gap-3">
          {count > 0 && <Link href="/cart" className="btn">Към количката ({count})</Link>}
          <Link href="/menu" className={count > 0 ? "btn-quiet" : "btn"}>Виж цялото меню</Link>
          <div className="grid grid-cols-2 gap-3">
            {undoButton}
            <button type="button" className="btn-quiet px-4" onClick={() => setChoices([])}>Отначало</button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <h1 className="sr-only">{title}</h1>
      <div className="flex min-h-11 items-center justify-between text-lg">
        <p className="text-muted">{choices.length + 1} от {deck.length}</p>
        {count > 0 && <Link href="/cart" className="flex items-center gap-2 rounded-md py-2 font-semibold underline" {...CART_TARGET}><CartIcon />Количка ({count})</Link>}
      </div>
      <div className="relative min-h-0 flex-1">
        {next && (
          <article key={next.id} aria-hidden className="absolute inset-0 overflow-hidden rounded-xl bg-panel">
            <Face product={next} />
          </article>
        )}
        <article
          key={product.id}
          ref={card}
          data-testid="card"
          className="absolute inset-0 cursor-grab touch-pan-y overflow-hidden rounded-xl bg-panel select-none active:cursor-grabbing"
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || leaving.current) return;
            if (e.pointerType === "touch" && (e.clientX < EDGE || e.clientX > window.innerWidth - EDGE)) return;
            endDemo();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, lastX: e.clientX, lastT: e.timeStamp, speed: 0 };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d || d.id !== e.pointerId) return;
            const time = e.timeStamp - d.lastT;
            if (time > 0) {
              d.speed = (e.clientX - d.lastX) / time;
              d.lastX = e.clientX;
              d.lastT = e.timeStamp;
            }
            d.dx = e.clientX - d.x;
            move(d.dx);
          }}
          onPointerUp={(e) => release(e, false)}
          onPointerCancel={(e) => release(e, true)}
        >
          <Face product={product} />
          <span aria-hidden className="heading absolute top-5 left-5 rounded-md bg-olive px-4 py-1 text-3xl text-ink opacity-(--want,0)">Искам</span>
          <span aria-hidden className="heading absolute top-5 right-5 rounded-md bg-paper px-4 py-1 text-3xl text-ink opacity-(--skip,0)">Следващ</span>
          {demo && (
            <div className="swipe-hint">
              <svg viewBox="0 0 24 24" className="size-14" fill="#d4d4d2" stroke="#111112" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
                <path d="M9 13.5V4.7a1.7 1.7 0 0 1 3.4 0v5.6l5.3 1.1a2.4 2.4 0 0 1 1.9 2.7l-.7 4.6A3.3 3.3 0 0 1 15.6 21.5h-3.3a3.3 3.3 0 0 1-2.6-1.3l-4.3-5.5a1.6 1.6 0 0 1 2.4-2.1z" />
              </svg>
            </div>
          )}
        </article>
        {demo && <p className="swipe-hint-text"><span>← Плъзни наляво или надясно →</span></p>}
      </div>
      <p role="status" className="sr-only">{product.name}</p>
      {full && (
        <p role="alert" className="pt-3 text-lg text-danger">Количката е пълна. Изпрати я или махни нещо от нея.</p>
      )}
      <div className="mt-4 grid grid-cols-[1fr_auto_1fr] gap-3">
        <button type="button" className="btn-quiet min-h-14 px-3" onClick={() => decide(false)}>Следващ</button>
        {undoButton}
        <button ref={wantButton} type="button" className="btn min-h-14 px-3" onClick={() => decide(true)}>Искам</button>
      </div>
      {choosing && (
        <OptionDialog product={choosing} onChoose={(id) => finish(true, id)} onClose={() => setChoosing(null)} />
      )}
    </main>
  );
}

function Face({ product }: { product: MenuProduct }) {
  const { from, varies } = priceFrom(product);
  return (
    <>
      <Image
        src={imageUrl(product.image_path!)}
        alt=""
        fill
        sizes="(max-width: 448px) 100vw, 448px"
        loading="eager"
        draggable={false}
        className="pointer-events-none object-cover"
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink via-ink/85 to-transparent px-5 pt-20 pb-5">
        <h2 className="heading text-4xl leading-none text-balance">{product.name}</h2>
        {product.description && <p className="mt-2 line-clamp-3 text-lg leading-snug">{product.description}</p>}
        {product.options.length > 0 && <p className="mt-1 line-clamp-2">{product.options.map((o) => o.name).join(", ")}</p>}
        {product.allergens && <p className="mt-1 text-sm">Алергени: {product.allergens}</p>}
        <p className="mt-2 text-2xl">
          <span className="font-bold text-olive-light">{varies && "от "}{formatPrice(from)}</span>
          {product.amount && <span className="ml-3 text-lg">{product.amount}</span>}
        </p>
      </div>
    </>
  );
}
