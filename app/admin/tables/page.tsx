import type { Metadata } from "next";
import Link from "next/link";
import { requireStaff } from "@/lib/server/session";
import { getSiteOrigin, getTables, qrSvg } from "@/lib/server/tables";
import { TableList } from "./table-list";

export const metadata: Metadata = { title: "Маси" };

export default async function TablesPage() {
  await requireStaff("/admin/tables");
  const [origin, tables] = await Promise.all([getSiteOrigin(), getTables()]);
  const rows = await Promise.all(
    tables.map(async ({ id, name, active, ...rest }) => ({
      id, name, active, qr: origin && (await qrSvg(origin, { id, name, active, ...rest })),
    })),
  );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="heading text-3xl">Маси и QR кодове</h1>
        {origin && <Link href="/admin/tables/print" className="btn">Печат на всички</Link>}
      </div>
      {origin ? (
        <p className="mt-2 text-lg text-muted">
          Кодовете водят към <span className="font-semibold text-paper">{origin}</span>. Печатай ги чак когато това е окончателният адрес на сайта.
        </p>
      ) : (
        <p role="alert" className="mt-3 text-lg text-danger">QR кодовете са изключени, защото SITE_URL не е зададен.</p>
      )}
      <TableList tables={rows} />
    </>
  );
}
