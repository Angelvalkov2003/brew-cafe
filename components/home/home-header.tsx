"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CombosLink } from "@/components/combos-link";
import { InstagramLink } from "@/components/instagram-link";

const NAV_LOGO = 74;

/**
 * One logo for the whole page: large over the video, and with the first scroll
 * it glides into the bar. The movement is a CSS transition (.home-logo), so it
 * stays smooth however unevenly the page is scrolled, and never stops half way.
 */
export function HomeHeader({ table, promote }: { table: string | null; promote: boolean }) {
  const [docked, setDocked] = useState(false);
  const logo = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const measure = () => {
      const el = logo.current;
      el?.style.setProperty("--small", (NAV_LOGO / el.offsetWidth).toFixed(4));
    };
    // Different points for leaving and returning, so it cannot flicker between them.
    const scroll = () =>
      setDocked((now) => window.scrollY > window.innerHeight * (now ? 0.03 : 0.08));
    measure();
    scroll();
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("resize", measure);
    };
  }, []);

  const fade = `transition-opacity duration-500 ${docked ? "opacity-100" : "opacity-0"}`;
  return (
    <header className="fixed inset-x-0 top-0 z-20" data-docked={docked}>
      <div className={`absolute inset-0 bg-ink/95 ${fade}`} />
      <div className="home-line" />
      <div className="@container relative mx-auto h-18 max-w-3xl">
        <h1 className="home-logo">
          <span>
            <a ref={logo} href="#top">
              <Image src="/logo.webp" alt="BREW Bar & Dinner" width={400} height={346} preload className="h-auto w-full" />
            </a>
          </span>
        </h1>
        <div className="flex h-full items-center justify-end gap-3 px-4 font-semibold sm:gap-5 sm:text-lg">
          {table && <p className={`mr-auto ml-22 min-w-0 truncate font-bold text-olive-light ${fade}`}>{table}</p>}
          <nav className="relative flex shrink-0 items-center gap-3 sm:gap-5">
            <CombosLink promote={promote} />
            <Link href="/menu" className="py-2 hover:text-olive-light">Меню</Link>
            <a href="#contacts" className="hidden py-2 min-[380px]:block hover:text-olive-light">Контакти</a>
            <InstagramLink />
          </nav>
        </div>
      </div>
    </header>
  );
}
