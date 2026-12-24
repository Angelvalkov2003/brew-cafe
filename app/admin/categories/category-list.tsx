"use client";

import { useOptimistic, useState, useTransition } from "react";
import { deleteCategory, moveCategory, saveCategory } from "../actions";
import { ConfirmButton } from "@/components/admin/confirm-button";

type Row = { id: string; name: string; visible: boolean; count: number };

export function CategoryList({ categories }: { categories: Row[] }) {
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [pending, start] = useTransition();

  const run = (work: () => Promise<string | null | void>, done?: () => void) =>
    start(async () => {
      try {
        const message = (await work()) ?? null;
        setError(message);
        if (!message) done?.();
      } catch {
        setError("Не стана. Провери връзката и опитай пак.");
      }
    });

  return (
    <>
      <p className="mt-2 text-lg text-muted">Редът тук е редът в менюто. Скрита категория скрива и продуктите си.</p>
      {error && <p role="alert" className="mt-3 text-lg text-danger">{error}</p>}
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {categories.map((c, i) => (
          <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="flex">
              <button type="button" className="size-11 cursor-pointer text-xl disabled:opacity-25" disabled={pending || i === 0} aria-label={`${c.name} нагоре`} onClick={() => run(() => moveCategory(c.id, -1))}>↑</button>
              <button type="button" className="size-11 cursor-pointer text-xl disabled:opacity-25" disabled={pending || i === categories.length - 1} aria-label={`${c.name} надолу`} onClick={() => run(() => moveCategory(c.id, 1))}>↓</button>
            </div>
            {/* Saves when the field is left; the key resets it if the server kept another name. */}
            <input
              key={c.name}
              className="field min-w-52 flex-1"
              aria-label={`Име на ${c.name}`}
              defaultValue={c.name}
              maxLength={60}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              onBlur={(e) => {
                const value = e.target.value.trim();
                if (value !== c.name) run(() => saveCategory(c.id, value, null));
              }}
            />
            <Visible visible={c.visible} disabled={pending} save={(value) => run(() => saveCategory(c.id, null, value))} />
            <span className="w-24 text-right text-muted">
              {c.count > 0 ? `${c.count} прод.` : (
                <ConfirmButton label="Изтрий" title={`Изтриване на „${c.name}“`} text="Категорията е празна и ще изчезне от менюто." confirm="Изтрий" action={deleteCategory.bind(null, c.id)} className="cursor-pointer py-2 text-danger underline" />
              )}
            </span>
          </li>
        ))}
      </ul>
      <form
        className="mt-6 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => saveCategory(null, name, true), () => setName(""));
        }}
      >
        <label className="min-w-52 flex-1">
          <span className="text-lg font-semibold">Нова категория</span>
          <input className="field mt-1" required minLength={2} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="btn" disabled={pending}>Добави</button>
      </form>
    </>
  );
}

function Visible(props: { visible: boolean; disabled: boolean; save: (value: boolean) => void }) {
  const [, start] = useTransition();
  const [checked, setChecked] = useOptimistic(props.visible);
  return (
    <label className="flex min-h-12 cursor-pointer items-center gap-2 text-lg">
      <input
        type="checkbox"
        className="size-5 accent-olive"
        checked={checked}
        disabled={props.disabled}
        onChange={(e) => {
          const value = e.target.checked;
          start(() => {
            setChecked(value);
            props.save(value);
          });
        }}
      />
      Видима
    </label>
  );
}
