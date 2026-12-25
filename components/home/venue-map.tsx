"use client";

import { useEffect, useRef, useState } from "react";

/** Google's map is heavy, so it starts only after the visitor has stopped near it. */
export function VenueMap({ src }: { src: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (ready || !frame.current) return;
    let timer: ReturnType<typeof setTimeout>;
    let near = false;
    const wait = () => {
      clearTimeout(timer);
      if (near) timer = setTimeout(() => setReady(true), 700);
    };
    const observer = new IntersectionObserver(([entry]) => {
      near = entry.isIntersecting;
      wait();
    }, { rootMargin: "400px" });
    observer.observe(frame.current);
    window.addEventListener("scroll", wait, { passive: true });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener("scroll", wait);
    };
  }, [ready]);

  return (
    <iframe ref={frame} src={ready ? src : undefined} title="Карта: BREW, ул. Воден 1, Пловдив" referrerPolicy="no-referrer-when-downgrade" allowFullScreen className="mt-8 h-80 w-full rounded-xl border border-line bg-panel sm:h-96" />
  );
}
