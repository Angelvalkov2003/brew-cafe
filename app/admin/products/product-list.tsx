"use client";

import Image from "next/image";
import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { setProductFlag } from "../actions";
import { formatPrice } from "@/lib/format";
import { imageUrl } from "@/lib/image-url";
import type { AdminCategory, AdminProduct } from "@/lib/types";

const FILTERS = {
  all: ["Всички", () => true],
  promoted: ["Промотирани", (p: AdminProduct) => p.promoted],
  out: ["Изчерпани", (p: AdminProduct) => !p.available],
  hidden: ["Скрити", (p: AdminProduct) => !p.visible],
  photo: ["Без снимка", (p: AdminProduct) => !p.image_path],
  review: ["За проверка", (p: AdminProduct) => p.review_note !== null],
} as const;

export function ProductList({ menu }: { menu: AdminCategory[] }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<keyof typeof FILTERS>("all");
  const needle = search.trim().toLowerCase();
  const shown = menu
    .map((c) => ({
      ...c,
      products: c.products.filter((p) => p.name.toLowerCase().includes(needle) && FILTERS[filter][1](p)),
    }))
    .filter((c) => c.products.length > 0);

  return (
    <>
      <div className="mt-4 grid gap-3 sm:grid-cols-[2fr_1fr]">
        <input type="search" className="field" placeholder="Търси по име" aria-label="Търси по име" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="field" aria-label="Покажи" value={filter} onChange={(e) => setFilter(e.target.value as keyof typeof FILTERS)}>
          {Object.entries(FILTERS).map(([value, [label]]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {shown.length === 0 && <p className="py-12 text-center text-xl text-muted">Няма такива продукти.</p>}
      {shown.map((c) => (
        <section key={c.id} className="mt-8">
          <h2 className="heading border-b-2 border-olive pb-1 text-2xl">
            {c.name}{!c.visible && <span className="text-lg text-muted normal-case"> (скрита)</span>}
          </h2>
          <ul className="divide-y divide-line">
            {c.products.map((p) => <Row key={p.id} product={p} />)}
          </ul>
        </section>
      ))}
    </>
  );
}

function Row({ product: p }: { product: AdminProduct }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
      {p.image_path && (
        <Image src={imageUrl(p.image_path)} alt="" width={56} height={56} className="size-14 rounded-md object-cover" />
      )}
      <div className="min-w-52 flex-1">
        <Link href={`/admin/products/${p.id}`} className="text-xl font-bold underline decoration-olive underline-offset-4">{p.name}</Link>
        <p className="text-muted">
          {[formatPrice(p.price_cents), p.amount, { kitchen: "кухня", bar: "бар", both: "кухня и бар" }[p.station], p.combo && "комбо", !p.visible && "скрит"].filter(Boolean).join(" · ")}
        </p>
        {p.review_note && <p className="text-[#e0b030]">За проверка: {p.review_note}</p>}
        {p.promoted && !p.image_path && <p className="text-[#e0b030]">Промотиран, но без снимка. Не се показва в TinderFood.</p>}
      </div>
      <Flag product={p} flag="available" label="Наличен" />
      <Flag product={p} flag="promoted" label="Промотиран" />
    </li>
  );
}

function Flag({ product, flag, label }: { product: AdminProduct; flag: "available" | "promoted"; label: string }) {
  const [pending, start] = useTransition();
  // Moves at once and falls back to the saved value if saving fails.
  const [checked, setChecked] = useOptimistic(product[flag]);
  const [failed, setFailed] = useState(false);
  return (
    <label className={`flex min-h-12 cursor-pointer items-center gap-2 text-lg ${pending ? "opacity-50" : ""}`}>
      <input
        type="checkbox"
        className="size-5 accent-olive"
        aria-label={`${label}: ${product.name}`}
        checked={checked}
        disabled={pending}
        onChange={(e) => {
          const value = e.target.checked;
          start(async () => {
            setChecked(value);
            try {
              setFailed((await setProductFlag(product.id, flag, value)) !== null);
            } catch {
              setFailed(true);
            }
          });
        }}
      />
      {label}
      {failed && <span role="alert" className="text-danger">Не се записа</span>}
    </label>
  );
}
