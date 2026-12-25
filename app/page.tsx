import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { connection } from "next/server";
import { HeroVideo } from "@/components/home/hero-video";
import { HomeHeader } from "@/components/home/home-header";
import { INSTAGRAM } from "@/components/instagram-link";
import { PausedNotice } from "@/components/paused-notice";
import { comboDeck, tinderDeck } from "@/lib/deck";
import { imageUrl } from "@/lib/image-url";
import { getMenu } from "@/lib/server/menu";
import { getScannedTable } from "@/lib/server/tables";

export const metadata: Metadata = { alternates: { canonical: "/" } };

const PLACE = encodeURIComponent("ул. Воден 1, Пловдив, България");
const MAP = `https://www.google.com/maps/search/?api=1&query=${PLACE}`;
const MAP_FRAME = `https://www.google.com/maps?q=${PLACE}&z=16&hl=bg&output=embed`;

// For search engines: what this place is and where.
const venue = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "BarOrPub",
  name: "BREW Bar & Dinner",
  telephone: "+359898883828",
  address: { "@type": "PostalAddress", streetAddress: "ул. Воден 1", addressLocality: "Пловдив", addressCountry: "BG" },
  sameAs: [INSTAGRAM],
});

export default async function Home() {
  await connection();
  // The address and phone must show even when the database is down.
  const [menu, table, notice] = await Promise.all([
    getMenu().catch(() => []),
    getScannedTable().catch(() => null),
    PausedNotice().catch(() => null),
  ]);
  const deck = tinderDeck(menu);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: venue }} />
      <HomeHeader table={table?.name ?? null} promote={comboDeck(menu).length > 0} />
      <main id="top">
        <section className="relative flex h-svh min-h-88 flex-col justify-end">
          <HeroVideo />
          <div className="relative mx-auto flex w-full max-w-md flex-col gap-3 px-4 pb-20 text-center short:max-w-xl short:flex-row short:flex-wrap short:pb-5">
            {table && <p className="w-full text-xl font-bold">Поръчваш за {table.name}</p>}
            <Link href="/menu" className="btn min-h-14 short:flex-1">Виж менюто и поръчай</Link>
            {deck.length > 0 && <Link href="/tinder" className="btn-quiet min-h-14 bg-ink/80 short:flex-1">Избери с TinderFood</Link>}
          </div>
        </section>
        {notice}
        {deck.length > 0 && (
          <section className="mx-auto max-w-3xl overflow-hidden px-4 py-16 sm:flex sm:items-center sm:gap-12">
            <div className="relative mx-auto h-80 w-56 shrink-0">
              {deck.slice(0, 3).map((p, i) => (
                <Image
                  key={p.id}
                  src={imageUrl(p.image_path!)}
                  alt={p.name}
                  width={224}
                  height={320}
                  className="absolute inset-0 size-full origin-bottom rounded-xl border-2 border-ink object-cover"
                  style={{ zIndex: 3 - i, rotate: `${[0, 9, -9][i]}deg`, scale: i ? 0.94 : 1 }}
                />
              ))}
            </div>
            <div className="mt-10 sm:mt-0">
              <h2 className="heading text-4xl text-balance">Не знаеш какво ти се яде?</h2>
              <p className="mt-3 text-xl">Плъзни надясно за „искам“ и наляво за следващото. Каквото харесаш, отива в количката.</p>
              <Link href="/tinder" className="btn mt-6 w-full sm:w-auto">Отвори TinderFood</Link>
            </div>
          </section>
        )}
        {menu.length > 0 && (
          <section className="mx-auto max-w-3xl px-4 py-16">
            <h2 className="heading border-b-2 border-olive pb-1 text-4xl">Меню</h2>
            <ul className="sm:columns-2 sm:gap-8">
              {menu.map((c) => (
                <li key={c.id} className="break-inside-avoid">
                  <Link href={`/menu#${c.id}`} className="block border-b border-line py-3.5 text-xl font-semibold hover:text-olive-light">{c.name}</Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
      <footer id="contacts" className="border-t border-line bg-ink/80">
        <div className="mx-auto max-w-3xl px-4 pt-14 pb-[max(3.5rem,env(safe-area-inset-bottom))]">
          <h2 className="heading text-4xl">Заповядай</h2>
          <address className="mt-4 grid gap-6 text-xl not-italic sm:grid-cols-3">
            <p>
              Пловдив, ул. Воден 1<br />
              <a href={MAP} target="_blank" rel="noreferrer" className="inline-block py-2 font-semibold text-olive-light underline">Покажи на картата</a>
            </p>
            <p>
              Резервации<br />
              <a href="tel:+359898883828" className="inline-block py-2 font-semibold text-olive-light underline">089 888 3828</a>
            </p>
            <p>
              Последвай ни<br />
              <a href={INSTAGRAM} target="_blank" rel="noreferrer" className="inline-block py-2 font-semibold text-olive-light underline">Instagram</a>
            </p>
          </address>
          <iframe src={MAP_FRAME} title="Карта: BREW, ул. Воден 1, Пловдив" loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen className="mt-8 h-80 w-full rounded-xl border border-line bg-panel sm:h-96" />
        </div>
      </footer>
    </>
  );
}
