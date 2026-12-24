import Image from "next/image";
import Link from "next/link";
import { InstagramLink } from "@/components/instagram-link";
import { getScannedTable } from "@/lib/server/tables";

export async function SiteHeader() {
  const table = await getScannedTable();
  return (
    <header className="mx-auto flex h-18 w-full max-w-3xl shrink-0 items-center gap-4 px-4">
      <Link href="/" aria-label="BREW, начална страница" className="shrink-0">
        <Image src="/logo.webp" alt="BREW Bar & Dinner" width={74} height={64} loading="eager" />
      </Link>
      {table && <p className="min-w-0 truncate text-lg font-bold text-olive-light">{table.name}</p>}
      <nav className="ml-auto flex shrink-0 items-center gap-4 text-lg font-semibold">
        <Link href="/combos" className="py-2 hover:text-olive-light">Комбота</Link>
        <Link href="/menu" className="py-2 hover:text-olive-light">Меню</Link>
        <InstagramLink />
      </nav>
    </header>
  );
}
