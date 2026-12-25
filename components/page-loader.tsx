"use client";

import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/** Staff screens open at once, without the show. */
const STAFF = /^\/(admin|kitchen|bar|login)(\/|$)/;
const SHORTEST = 850;
const LONGEST = 8_000;

type Trip = { run: number; from: string; startedAt: number; done: boolean };

/**
 * Full-screen logo that fills up like a glass. The first one is pure CSS, so it
 * leaves by itself even if the scripts never load. Later ones start with the
 * press of a link and stay until the new page is there.
 */
export function PageLoader() {
  const pathname = usePathname();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [finished, setFinished] = useState(-1);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const link = e.target instanceof Element ? e.target.closest("a") : null;
      if (!link?.href || link.target || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const to = new URL(link.href);
      if (to.origin !== location.origin || to.pathname === location.pathname || STAFF.test(to.pathname)) return;
      setTrip((t) => ({ run: (t?.run ?? 0) + 1, from: location.pathname, startedAt: performance.now(), done: false }));
    };
    // Before Next handles the press and cancels it.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => {
    if (!trip || trip.done) return;
    const until = trip.startedAt + (pathname === trip.from ? LONGEST : SHORTEST);
    const timer = setTimeout(() => setTrip({ ...trip, done: true }), Math.max(0, until - performance.now()));
    return () => clearTimeout(timer);
  }, [trip, pathname]);

  const run = trip?.run ?? 0;
  // Taken out completely: even hidden, its endless animations made the page stutter.
  if (STAFF.test(pathname) || finished === run) return null;
  const state = !trip ? "first" : trip.done ? "out" : "in";
  const logo = (className: string) => (
    <Image src="/logo.webp" alt="" width={400} height={346} loading="eager" className={`h-auto w-full ${className}`} />
  );
  return (
    <div
      key={run}
      className="loader"
      data-state={state}
      data-testid="loader"
      aria-hidden
      onAnimationEnd={(e) => e.animationName === "loader-out" && setFinished(run)}
    >
      <div className="loader-logo">
        {logo("opacity-20 grayscale")}
        <div className="loader-fill">
          <div>{logo("")}</div>
        </div>
        <div className="loader-level">
          <div>
            <svg viewBox="0 0 700 24" preserveAspectRatio="none">
            <path d="M0 12 Q50 0 100 12 T200 12 T300 12 T400 12 T500 12 T600 12 T700 12" fill="none" stroke="currentColor" strokeWidth="4" vectorEffect="non-scaling-stroke" />
            </svg>
          </div>
        </div>
        {[12, 27, 41, 58, 70, 86].map((left, i) => (
          <i key={left} style={{ left: `${left}%`, width: 5 + (i % 3) * 3, animationDelay: `${(i * 0.37) % 1.1}s` }} />
        ))}
      </div>
    </div>
  );
}
