"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef } from "react";

const NAV_LOGO = 74;

/**
 * One logo for the whole page: large over the video, shrinking into the bar with
 * the scroll. CSS does the maths (.home-logo); this only reports how far along it is.
 */
export function HomeHeader({ table }: { table: string | null }) {
  const header = useRef<HTMLElement>(null);
  const logo = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const update = () => {
      frame = 0;
      const el = header.current;
      if (!el || !logo.current) return;
      let p = Math.min(1, Math.max(0, window.scrollY / (window.innerHeight * 0.55)));
      if (reduced.matches) p = p < 0.5 ? 0 : 1;
      el.style.setProperty("--p", p.toFixed(4));
      el.style.setProperty("--small", (NAV_LOGO / logo.current.offsetWidth).toFixed(4));
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    reduced.addEventListener("change", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      reduced.removeEventListener("change", schedule);
    };
  }, []);

  return (
    <header ref={header} className="fixed inset-x-0 top-0 z-20">
      <div className="absolute inset-0 border-b border-line bg-ink/95 opacity-(--p,0)" />
      <div className="@container relative mx-auto h-18 max-w-3xl">
        <h1>
          <a ref={logo} href="#top" className="home-logo">
            <Image src="/logo.webp" alt="BREW Bar & Dinner" width={400} height={346} preload className="h-auto w-full" />
          </a>
        </h1>
        <div className="flex h-full items-center justify-end gap-5 px-4 text-lg font-semibold">
          {table && <p className="mr-auto ml-22 min-w-0 truncate font-bold text-olive-light opacity-(--p,0)">{table}</p>}
          <nav className="flex shrink-0 gap-5">
            <Link href="/menu" className="py-2 hover:text-olive-light">Меню</Link>
            <a href="#contacts" className="py-2 hover:text-olive-light">Контакти</a>
          </nav>
        </div>
      </div>
    </header>
  );
}
