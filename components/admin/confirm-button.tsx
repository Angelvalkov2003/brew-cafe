"use client";

import { useRef, useState, useTransition } from "react";

/** A button that explains the consequence first and shows what went wrong. */
export function ConfirmButton(props: {
  label: string;
  title: string;
  text: string;
  confirm: string;
  /** Resolves to an error message, or null when it worked. */
  action: () => Promise<string | null>;
  className?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = () =>
    start(async () => {
      try {
        const message = await props.action();
        setError(message);
        if (!message) dialog.current?.close();
      } catch {
        setError("Не стана. Провери връзката и опитай пак.");
      }
    });

  return (
    <>
      <button
        type="button"
        className={props.className ?? "btn-quiet"}
        onClick={() => {
          setError(null);
          dialog.current?.showModal();
        }}
      >
        {props.label}
      </button>
      <dialog ref={dialog} aria-label={props.title} className="m-auto w-[min(28rem,calc(100%-2rem))] rounded-xl border border-line bg-panel p-5 text-paper">
        <h2 className="heading text-2xl">{props.title}</h2>
        <p className="mt-2 text-lg">{props.text}</p>
        {error && <p role="alert" className="mt-3 text-lg text-danger">{error}</p>}
        <div className="mt-5 flex flex-wrap gap-3">
          <button type="button" className="btn bg-danger hover:bg-danger/85" disabled={pending} onClick={run}>
            {pending ? "Момент…" : props.confirm}
          </button>
          <button type="button" className="btn-quiet" disabled={pending} onClick={() => dialog.current?.close()}>
            Назад
          </button>
        </div>
      </dialog>
    </>
  );
}
