"use client";

import { useEffect, useRef } from "react";
import { formatPrice } from "@/lib/format";
import type { MenuProduct } from "@/lib/types";

export function OptionDialog(props: { product: MenuProduct; onChoose: (optionId: string) => void; onClose: () => void }) {
  const { product, onChoose, onClose } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current.close()}
      aria-labelledby="choose-title"
      className="mx-auto mt-auto mb-0 w-full max-w-lg rounded-t-xl border border-line bg-panel p-0 text-paper sm:mb-auto sm:rounded-xl"
    >
      <div className="p-5">
        <h2 id="choose-title" className="heading text-2xl">{product.name}</h2>
        <ul className="mt-4 space-y-2">
          {product.options.map((option) => (
            <li key={option.id}>
              <button
                type="button"
                disabled={!option.available}
                className="btn-quiet w-full justify-between bg-ink"
                onClick={() => {
                  onChoose(option.id);
                  dialog.current?.close();
                }}
              >
                <span>{option.name}</span>
                <span className="text-olive-light">{option.available ? formatPrice(option.price_cents) : "Изчерпано"}</span>
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="mt-3 min-h-12 w-full cursor-pointer text-lg" onClick={() => dialog.current?.close()}>
          Затвори
        </button>
      </div>
    </dialog>
  );
}
