"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const SEEN = "brew-promo-seen";
const AFTER = 5_000;
const STAYS = 12_000;

/** The glowing link in the bar, and once per visit a hint that drops from it. */
export function CombosLink({ promote }: { promote: boolean }) {
  const pathname = usePathname();
  const active = promote && pathname !== "/combos";
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active || !box.current || sessionStorage.getItem(SEEN)) return;
    let hide: ReturnType<typeof setTimeout>;
    // The bar scrolls away with the menu, so the hint waits until it can be seen.
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      sessionStorage.setItem(SEEN, "1");
      setOpen(true);
      hide = setTimeout(() => setOpen(false), STAYS);
    });
    // Counted from opening the site, not from each page in it.
    const show = setTimeout(() => box.current && observer.observe(box.current), Math.max(0, AFTER - performance.now()));
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
      observer.disconnect();
    };
  }, [active]);

  return (
    <div ref={box} className="relative">
      <Link href="/combos" className={`block py-2 hover:text-olive-light ${active ? "glow" : ""}`}>Комбота</Link>
      {active && (
        <div className="promo" data-open={open} role="status">
          <Link href="/combos" className="py-2.5 pl-4">Виж нашите промоции</Link>
          <button type="button" aria-label="Затвори съобщението" className="grid size-11 cursor-pointer place-items-center text-2xl leading-none" onClick={() => setOpen(false)}>×</button>
        </div>
      )}
    </div>
  );
}
