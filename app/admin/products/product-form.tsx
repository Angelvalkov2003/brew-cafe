"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";
import { saveProduct } from "../actions";
import { parsePrice, priceInput } from "@/lib/format";
import { imageUrl } from "@/lib/image-url";
import { shrinkImage } from "@/lib/shrink-image";
import type { AdminProduct, Station } from "@/lib/types";
import type { ProductInput } from "@/lib/validation";

type OptionRow = { key: number; id: string | null; name: string; price: string; available: boolean };
const MAX_UPLOAD = 3.5 * 1024 * 1024;

export function ProductForm(props: {
  product: AdminProduct | null;
  categories: { id: string; name: string }[];
}) {
  const { product, categories } = props;
  const [form, setForm] = useState({
    category_id: product?.category_id ?? categories[0]?.id ?? "",
    name: product?.name ?? "",
    amount: product?.amount ?? "",
    description: product?.description ?? "",
    allergens: product?.allergens ?? "",
    price: product ? priceInput(product.price_cents) : "",
    station: product?.station ?? ("kitchen" as Station | "both"),
    combo: product?.combo ?? false,
    kitchen_part: product?.kitchen_part ?? "",
    bar_part: product?.bar_part ?? "",
    image_path: product?.image_path ?? null,
    promoted: product?.promoted ?? false,
    available: product?.available ?? true,
    visible: product?.visible ?? true,
    contains_alcohol: product?.contains_alcohol ?? false,
    sort_order: product ? String(product.sort_order) : "",
    review_note: product?.review_note ?? null,
  });
  const [options, setOptions] = useState<OptionRow[]>(
    (product?.options ?? []).map((o, key) => ({
      key, id: o.id, name: o.name, price: priceInput(o.price_cents), available: o.available,
    })),
  );
  const [nextKey, setNextKey] = useState(options.length);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => () => {
    if (photo) URL.revokeObjectURL(photo.url);
  }, [photo]);

  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const setOption = (key: number, patch: Partial<OptionRow>) =>
    setOptions((all) => all.map((o) => (o.key === key ? { ...o, ...patch } : o)));
  const text = (name: "name" | "amount" | "description" | "allergens" | "price" | "sort_order" | "kitchen_part" | "bar_part") => ({
    className: "field mt-1",
    value: form[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set({ [name]: e.target.value }),
  });
  const check = (name: "available" | "visible" | "promoted" | "contains_alcohol" | "combo", label: string) => (
    <label className="flex min-h-12 cursor-pointer items-center gap-3 text-lg">
      <input type="checkbox" className="size-5 accent-olive" checked={form[name]} onChange={(e) => set({ [name]: e.target.checked })} />
      {label}
    </label>
  );

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const { price, sort_order, ...rest } = form;
    const cents = parsePrice(price);
    const rows = options.map(({ id, name, price, available }) => ({ id, name, available, price_cents: parsePrice(price) }));
    if (cents === null || rows.some((o) => o.price_cents === null)) {
      return setError("Цената трябва да е число, например 3,80.");
    }
    setError(null);
    start(async () => {
      try {
        const data = new FormData();
        const body: ProductInput = {
          ...rest,
          id: product?.id ?? null,
          version: product?.version ?? null,
          price_cents: cents,
          sort_order: sort_order === "" ? null : Number(sort_order),
          options: rows as ProductInput["options"],
        };
        data.set("product", JSON.stringify(body));
        if (photo) {
          const small = await shrinkImage(photo.file);
          if (small.size > MAX_UPLOAD) return setError("Снимката е твърде голяма. Избери друга или я запази като JPG.");
          data.set("photo", small, "photo");
        }
        setError(await saveProduct(data));
      } catch (e) {
        unstable_rethrow(e); // the redirect after a successful save
        setError("Не се записа. Провери връзката и опитай пак.");
      }
    });
  }

  const shownPhoto = photo?.url ?? (form.image_path && imageUrl(form.image_path));

  return (
    <form onSubmit={submit} className="max-w-2xl space-y-5">
      <h1 className="heading text-3xl">{product ? product.name : "Нов продукт"}</h1>
      {form.review_note !== null && (
        <div className="rounded-md border border-[#e0b030] p-3 text-lg">
          <p>За проверка: {form.review_note}</p>
          <button type="button" className="mt-1 cursor-pointer py-1 underline" onClick={() => set({ review_note: null })}>Проверено е, махни бележката</button>
        </div>
      )}
      <label className="block">
        <span className="text-lg font-semibold">Име</span>
        <input {...text("name")} required minLength={2} maxLength={80} />
      </label>
      <div className="grid gap-5 sm:grid-cols-2">
        <label>
          <span className="text-lg font-semibold">Категория</span>
          <select className="field mt-1" required value={form.category_id} onChange={(e) => set({ category_id: e.target.value })}>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <fieldset>
          <legend className="text-lg font-semibold">Къде се приготвя</legend>
          <div className="mt-1 flex min-h-12 items-center gap-6 text-lg">
            {([["kitchen", "Кухня"], ["bar", "Бар"], ["both", "И двете"]] as const).map(([value, label]) => (
              <label key={value} className="flex cursor-pointer items-center gap-2 py-2">
                <input type="radio" name="station" className="size-5 accent-olive" checked={form.station === value} onChange={() => set({ station: value })} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {form.station === "both" && (
          <>
            <label>
              <span className="text-lg font-semibold">Какво прави кухнята</span>
              <input {...text("kitchen_part")} required maxLength={60} placeholder="Клуб сандвич" />
            </label>
            <label>
              <span className="text-lg font-semibold">Какво прави барът</span>
              <input {...text("bar_part")} required maxLength={60} placeholder="Домашна лимонада" />
            </label>
          </>
        )}
        <label>
          <span className="text-lg font-semibold">Цена в евро</span>
          <input {...text("price")} required inputMode="decimal" placeholder="3,80" />
        </label>
        <label>
          <span className="text-lg font-semibold">Грамаж или милилитри</span>
          <input {...text("amount")} maxLength={30} placeholder="300 г" />
        </label>
      </div>
      <label className="block">
        <span className="text-lg font-semibold">Описание</span>
        <textarea {...text("description")} rows={3} maxLength={400} />
      </label>
      <label className="block">
        <span className="text-lg font-semibold">Алергени</span>
        <input {...text("allergens")} maxLength={200} placeholder="Например: мляко, глутен" />
      </label>

      <section>
        <h2 className="text-lg font-semibold">Снимка</h2>
        {shownPhoto && (
          <Image src={shownPhoto} alt="Снимка на продукта" width={240} height={320} unoptimized className="mt-2 max-h-80 w-60 rounded-md object-cover" />
        )}
        <div className="mt-2 flex flex-wrap items-center gap-4">
          <label className="btn-quiet cursor-pointer focus-within:outline-2 focus-within:outline-olive-light">
            {shownPhoto ? "Смени снимката" : "Избери снимка"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) setPhoto({ file, url: URL.createObjectURL(file) });
                e.target.value = "";
              }}
            />
          </label>
          {shownPhoto && (
            <button type="button" className="cursor-pointer py-2 text-lg text-danger underline" onClick={() => { setPhoto(null); set({ image_path: null }); }}>Махни снимката</button>
          )}
        </div>
        <p className="mt-2 text-muted">За TinderFood е най-добре вертикална снимка.</p>
      </section>

      <section>
        <h2 className="text-lg font-semibold">Варианти</h2>
        <p className="text-muted">Вкус или сос, който клиентът трябва да избере. Цената им замества основната.</p>
        <ul className="mt-2 space-y-3">
          {options.map((o) => (
            <li key={o.key} className="grid grid-cols-[1fr_6rem] items-center gap-2 sm:grid-cols-[1fr_6rem_auto_auto]">
              <input className="field" required maxLength={60} placeholder="Име" aria-label="Име на вариант" value={o.name} onChange={(e) => setOption(o.key, { name: e.target.value })} />
              <input className="field" required inputMode="decimal" aria-label={`Цена на ${o.name || "вариант"}`} value={o.price} onChange={(e) => setOption(o.key, { price: e.target.value })} />
              <label className="flex cursor-pointer items-center gap-2 text-lg">
                <input type="checkbox" className="size-5 accent-olive" checked={o.available} onChange={(e) => setOption(o.key, { available: e.target.checked })} />
                Наличен
              </label>
              <button type="button" className="cursor-pointer py-2 text-right text-lg text-danger underline" onClick={() => setOptions(options.filter((x) => x.key !== o.key))}>Махни</button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="btn-quiet mt-3"
          disabled={options.length >= 30}
          onClick={() => {
            setOptions([...options, { key: nextKey, id: null, name: "", price: form.price, available: true }]);
            setNextKey(nextKey + 1);
          }}
        >
          Добави вариант
        </button>
      </section>

      <fieldset className="grid sm:grid-cols-2">
        <legend className="text-lg font-semibold">Показване</legend>
        {check("available", "Наличен")}
        {check("visible", "Видим в менюто")}
        {check("promoted", "Промотиран (в TinderFood)")}
        {check("combo", "Комбо (в страница Комбота)")}
        {check("contains_alcohol", "Съдържа алкохол (18+)")}
        {(form.promoted || form.combo) && !shownPhoto && <p className="text-lg text-[#e0b030] sm:col-span-2">Без снимка няма да се показва в TinderFood и Комбота.</p>}
      </fieldset>
      <label className="block max-w-60">
        <span className="text-lg font-semibold">Ред в категорията</span>
        <input {...text("sort_order")} type="number" min={0} max={9999} placeholder="Последен" />
      </label>

      {error && <p role="alert" className="text-lg text-danger">{error}</p>}
      <div className="flex gap-3">
        <button className="btn" disabled={pending}>{pending ? "Записваме…" : "Запази"}</button>
        <Link href="/admin/products" className="btn-quiet">Отказ</Link>
      </div>
    </form>
  );
}
