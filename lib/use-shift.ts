import { useCallback, useEffect, useRef, useState } from "react";

export type Sound = "new" | "cancelled" | "lost";

// Frequency and start of each beep, in Hz and seconds.
const TUNES: Record<Sound, [number, number][]> = {
  new: [[880, 0], [1175, 0.18], [1568, 0.36], [880, 0.8], [1175, 0.98], [1568, 1.16]],
  cancelled: [[660, 0], [440, 0.25], [660, 0.6], [440, 0.85]],
  lost: [[330, 0], [330, 0.5], [330, 1]],
};

/**
 * Sound and a screen that stays awake. Browsers allow both only after a tap, so
 * the shift has to be started again every time the page is opened.
 */
export function useShift() {
  const audio = useRef<AudioContext | null>(null);
  const lock = useRef<WakeLockSentinel | null>(null);
  const [sound, setSound] = useState(false);
  const [awake, setAwake] = useState(false);

  const stayAwake = useCallback(async () => {
    if (lock.current && !lock.current.released) return;
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      lock.current = sentinel;
      setAwake(true);
      sentinel.addEventListener("release", () => setAwake(false));
    } catch {
      setAwake(false);
    }
  }, []);

  const play = useCallback((tune: Sound) => {
    const ctx = audio.current;
    if (ctx?.state !== "running") return;
    for (const [frequency, at] of TUNES[tune]) {
      const start = ctx.currentTime + at;
      const beep = ctx.createOscillator();
      const volume = ctx.createGain();
      beep.type = "triangle";
      beep.frequency.value = frequency;
      volume.gain.setValueAtTime(0, start);
      volume.gain.linearRampToValueAtTime(0.9, start + 0.01);
      volume.gain.exponentialRampToValueAtTime(0.001, start + (tune === "lost" ? 0.4 : 0.17));
      beep.connect(volume).connect(ctx.destination);
      beep.start(start);
      beep.stop(start + 0.45);
    }
  }, []);

  const start = useCallback(async () => {
    void stayAwake();
    try {
      if (!audio.current) {
        const ctx = new AudioContext();
        audio.current = ctx;
        // A call or another app can silence the page; then the button must come back.
        ctx.onstatechange = () => setSound(ctx.state === "running");
      }
      await audio.current.resume();
      setSound(audio.current.state === "running");
      play("new");
    } catch {
      setSound(false);
    }
  }, [play, stayAwake]);

  // The system releases the screen whenever the page is hidden.
  useEffect(() => {
    const back = () => {
      if (document.hidden || !audio.current) return;
      void stayAwake();
      audio.current.resume().catch(() => {});
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      void audio.current?.close();
      audio.current = null;
      void lock.current?.release();
    };
  }, [stayAwake]);

  return { sound, awake, start, play };
}
