"use client";

import Image from "next/image";
import { useState, useTransition } from "react";
import { deleteTable, replaceTableCode, saveTable } from "../actions";
import { ConfirmButton } from "@/components/admin/confirm-button";

type Row = { id: string; name: string; active: boolean; qr: string | null };

export function TableList({ tables }: { tables: Row[] }) {
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [pending, start] = useTransition();

  const run = (work: () => Promise<string | null>, done?: () => void) =>
    start(async () => {
      try {
        const message = await work();
        setError(message);
        if (!message) done?.();
      } catch {
        setError("Не стана. Провери връзката и опитай пак.");
      }
    });

  return (
    <>
      {error && <p role="alert" className="mt-3 text-lg text-danger">{error}</p>}
      <ul className="mt-6 divide-y divide-line border-y border-line">
        {tables.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 py-4">
            {t.qr && (
              <Image src={t.qr} alt={`QR код за ${t.name}`} width={112} height={112} unoptimized className={`size-28 rounded-md ${t.active ? "" : "opacity-25"}`} />
            )}
            <div className="min-w-56 flex-1">
              <input
                key={t.name}
                className="field"
                aria-label={`Име на ${t.name}`}
                defaultValue={t.name}
                maxLength={40}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                onBlur={(e) => {
                  const value = e.target.value.trim();
                  if (value !== t.name) run(() => saveTable(t.id, value, null));
                }}
              />
              {!t.active && <p className="mt-1 text-[#e0b030]">Изключена: кодът ѝ не работи.</p>}
            </div>
            <div className="flex flex-wrap gap-x-5 text-lg">
              {t.qr && t.active && (
                <>
                  <a href={`/api/staff/tables/${t.id}/qr`} className="py-2 underline">Свали</a>
                  <a href={`/admin/tables/print?id=${t.id}`} className="py-2 underline">Печат</a>
                </>
              )}
              <button type="button" disabled={pending} className="cursor-pointer py-2 underline disabled:opacity-50" onClick={() => run(() => saveTable(t.id, null, !t.active))}>
                {t.active ? "Изключи" : "Включи"}
              </button>
              <ConfirmButton
                label="Нов код"
                title={`Нов код за ${t.name}`}
                text="Отпечатаният код спира да работи веднага и трябва да залепиш нов."
                confirm="Смени кода"
                action={replaceTableCode.bind(null, t.id)}
                className="cursor-pointer py-2 underline"
              />
              <ConfirmButton
                label="Изтрий"
                title={`Изтриване на ${t.name}`}
                text="Кодът ѝ спира да работи завинаги. Старите поръчки остават."
                confirm="Изтрий масата"
                action={deleteTable.bind(null, t.id)}
                className="cursor-pointer py-2 text-danger underline"
              />
            </div>
          </li>
        ))}
      </ul>
      <form
        className="mt-6 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => saveTable(null, name, true), () => setName(""));
        }}
      >
        <label className="min-w-52 flex-1">
          <span className="text-lg font-semibold">Нова маса</span>
          <input className="field mt-1" required maxLength={40} placeholder="Например: Тераса 1" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="btn" disabled={pending}>Добави</button>
      </form>
    </>
  );
}
