"use client";

import Image from "next/image";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const QUERY = "(prefers-reduced-motion: reduce)";

function subscribe(notify: () => void) {
  const media = matchMedia(QUERY);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

/** People who asked for less motion or less data keep the still picture. */
function wantsVideo() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !matchMedia(QUERY).matches && !connection?.saveData;
}

export function HeroVideo() {
  const show = useSyncExternalStore(subscribe, wantsVideo, () => false);
  const video = useRef<HTMLVideoElement>(null);
  const [stopped, setStopped] = useState(false);
  // Until it really plays (a phone may refuse), there is nothing to pause.
  const [started, setStarted] = useState(false);

  useEffect(() => {
    const el = video.current;
    if (!el || !show) return;
    if (stopped) return el.pause();
    // Plays only while visible, to spare the battery.
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) el.play().catch(() => {});
      else el.pause();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [show, stopped]);

  return (
    <>
      <div className="absolute inset-0 overflow-hidden bg-ink">
        {/* Behind the upright video on wide screens. */}
        <Image src="/video/hero-blur.webp" alt="" fill unoptimized className="hidden scale-110 object-cover opacity-60 blur-2xl wide:block" />
        <div className="hero-frame absolute inset-0">
          <Image src="/video/hero-poster.jpg" alt="" fill preload sizes="(min-aspect-ratio: 4/5) 57vh, 100vw" className="object-cover" />
          {show && (
            <video
              ref={video}
              muted
              loop
              playsInline
              preload="auto"
              aria-hidden
              tabIndex={-1}
              disablePictureInPicture
              onPlaying={() => setStarted(true)}
              className={`absolute inset-0 size-full object-cover ${started ? "" : "opacity-0"}`}
            >
              <source src="/video/hero.webm" type='video/webm; codecs="av01.0.08M.10"' />
              <source src="/video/hero.mp4" type="video/mp4" />
            </video>
          )}
        </div>
        <div className="absolute inset-0 bg-gradient-to-b from-ink/70 via-ink/25 to-ink" />
      </div>
      {show && started && (
        <button
          type="button"
          onClick={() => setStopped(!stopped)}
          aria-label={stopped ? "Пусни видеото" : "Спри видеото"}
          className="absolute right-3 bottom-3 z-10 grid size-12 cursor-pointer place-items-center rounded-full bg-ink/60 hover:text-olive-light"
        >
          <svg viewBox="0 0 24 24" className="size-6 fill-current" aria-hidden>
            {stopped ? <path d="M7 4l13 8-13 8z" /> : <path d="M6 4h4v16H6zM14 4h4v16h-4z" />}
          </svg>
        </button>
      )}
    </>
  );
}
