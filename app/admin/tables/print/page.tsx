import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { requireStaff } from "@/lib/server/session";
import { getSiteOrigin, getTables, qrSvg } from "@/lib/server/tables";
import { PrintButton } from "./print-button";

export const metadata: Metadata = { title: "Печат на QR кодове" };

export default async function PrintPage({ searchParams }: { searchParams: Promise<{ id?: string | string[] }> }) {
  await requireStaff("/admin/tables/print");
  const { id } = await searchParams;
  const origin = await getSiteOrigin();
  const tables = (await getTables()).filter((t) => t.active && (!id || t.id === id));
  const cards = origin
    ? await Promise.all(tables.map(async (t) => ({ id: t.id, name: t.name, qr: await qrSvg(origin, t) })))
    : [];
  return (
    <>
      <div className="flex flex-wrap items-center gap-4 print:hidden">
        <PrintButton disabled={cards.length === 0} />
        <Link href="/admin/tables" className="text-lg underline">Назад към масите</Link>
        <p className="w-full text-lg text-muted">
          {cards.length === 0
            ? "Няма какво да се отпечата."
            : `Кодовете водят към ${origin}. След печата сканирай поне един с телефон.`}
        </p>
      </div>
      <ul className="mt-6 grid gap-4 sm:grid-cols-2 print:mt-0 print:grid-cols-2 print:gap-[6mm]">
        {cards.map((c) => (
          <li key={c.id} className="flex break-inside-avoid flex-col items-center rounded-lg border border-neutral-400 bg-white p-5 text-center text-black">
            <Image src="/logo.webp" alt="BREW" width={116} height={100} loading="eager" />
            <p className="heading mt-2 text-4xl">{c.name}</p>
            <Image src={c.qr} alt={`QR код за ${c.name}`} width={240} height={240} unoptimized className="size-60" />
            <p className="text-xl font-bold">Сканирай, избери и поръчай</p>
          </li>
        ))}
      </ul>
    </>
  );
}
