import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Невалиден QR код", robots: { index: false } };

export default function QrErrorPage() {
  return (
    <main className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="heading text-3xl">Този QR код вече не важи</h1>
      <p className="mt-2 text-lg">Кажи на персонала, за да го сменят. Може да поръчаш и без него: накрая ще напишеш къде седиш.</p>
      <Link href="/menu" className="btn mt-6 w-full">Към менюто</Link>
    </main>
  );
}
