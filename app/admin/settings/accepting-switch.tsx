"use client";

import { useState, useTransition } from "react";
import { setAccepting } from "../actions";

export function AcceptingSwitch({ accepting }: { accepting: boolean }) {
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <section className="mt-6 max-w-xl">
      <h2 className="text-2xl font-bold">
        {accepting ? "Приемаме поръчки от сайта" : "Поръчките от сайта са спрени"}
      </h2>
      <p className="mt-2 text-lg text-muted">
        {accepting
          ? "Спри ги, когато затваряте или кухнята не смогва. Менюто остава видимо, а персоналът може да въвежда поръчки."
          : "Клиентите виждат менюто, но не могат да поръчат. Персоналът може да въвежда поръчки."}
      </p>
      {failed && <p role="alert" className="mt-3 text-lg text-danger">Не стана. Опитай пак.</p>}
      <button
        type="button"
        disabled={pending}
        className={`${accepting ? "btn-quiet" : "btn"} mt-4`}
        onClick={() =>
          start(async () => {
            try {
              await setAccepting(!accepting);
              setFailed(false);
            } catch {
              setFailed(true);
            }
          })
        }
      >
        {accepting ? "Спри поръчките" : "Пусни поръчките"}
      </button>
    </section>
  );
}
