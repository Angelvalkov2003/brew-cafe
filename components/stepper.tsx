"use client";

export function Stepper(props: {
  label: string;
  quantity: number;
  max: boolean;
  onChange: (quantity: number) => void;
}) {
  const { label, quantity, max, onChange } = props;
  const button =
    "grid size-11 cursor-pointer place-items-center text-2xl font-bold hover:text-olive-light disabled:opacity-30";
  return (
    <div className="flex items-center rounded-md border border-olive bg-ink">
      <button type="button" className={button} onClick={() => onChange(quantity - 1)} aria-label={`Намали ${label}`}>
        −
      </button>
      <span className="min-w-6 text-center text-lg font-bold tabular-nums" aria-live="polite">{quantity}</span>
      <button type="button" className={button} disabled={max} onClick={() => onChange(quantity + 1)} aria-label={`Увеличи ${label}`}>
        +
      </button>
    </div>
  );
}
