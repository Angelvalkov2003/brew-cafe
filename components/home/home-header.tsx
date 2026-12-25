"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CombosLink } from "@/components/combos-link";
import { InstagramLink } from "@/components/instagram-link";

const NAV_LOGO = 74;

const DURATION = 1050;
/** The most one frame may advance: two frames of a 60 Hz screen. */
const LONGEST_STEP = 34;

/** Soft start, long soft landing. A larger lead runs further ahead. */
const glide = (t: number, lead: number) => {
  const u = 1 - (1 - t) ** lead;
  return u * u * (3 - 2 * u);
};

/**
 * One logo for the whole page: large over the video, and with the first scroll
 * it glides into the bar. It moves by frames shown, not by the clock: a phone
 * busy with a fast scroll skips frames, and a clock-driven animation would
 * then jump straight to its end.
 */
export function HomeHeader({ table, promote }: { table: string | null; promote: boolean }) {
  const [docked, setDocked] = useState(false);
  const logo = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const el = logo.current;
    if (!el) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let up = false;
    let progress = 0;
    let frame = 0;
    let last = 0;

    const draw = () => {
      el.style.setProperty("--x", glide(progress, 2.1).toFixed(4));
      el.style.setProperty("--y", glide(progress, 1.7).toFixed(4));
      el.style.setProperty("--s", glide(progress, 1.9).toFixed(4));
      el.style.setProperty("--glow", (up && progress > 0.45 ? Math.sin(((progress - 0.45) / 0.55) * Math.PI) : 0).toFixed(3));
    };
    const step = (now: number) => {
      const passed = Math.min(Math.max(now - last, 0), LONGEST_STEP) / DURATION;
      last = now;
      progress = Math.min(1, Math.max(0, progress + (up ? passed : -passed)));
      draw();
      frame = progress === (up ? 1 : 0) ? 0 : requestAnimationFrame(step);
    };
    const place = (animate: boolean) => {
      // Different points for leaving and returning, so it cannot flicker between them.
      const next = window.scrollY > window.innerHeight * (up ? 0.03 : 0.08);
      if (next === up) return;
      up = next;
      setDocked(up);
      if (!animate || still.matches) {
        cancelAnimationFrame(frame);
        frame = 0;
        progress = up ? 1 : 0;
        draw();
      } else if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(step);
      }
    };
    const measure = () => el.style.setProperty("--small", (NAV_LOGO / el.offsetWidth).toFixed(4));
    const scroll = () => place(true);
    measure();
    place(false);
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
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
        <h1 ref={logo} className="home-logo">
          <span>
            <a href="#top">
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
