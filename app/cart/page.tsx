import type { Metadata } from "next";
import { connection } from "next/server";
import { PausedNotice } from "@/components/paused-notice";
import { SiteHeader } from "@/components/site-header";
import { getFreshMenu } from "@/lib/server/menu";
import { getScannedTable } from "@/lib/server/tables";
import { CartView } from "./cart-view";

export const metadata: Metadata = { title: "Количка" };

export default async function CartPage() {
  await connection();
  const [menu, table] = await Promise.all([getFreshMenu(), getScannedTable()]);
  return (
    <>
      <SiteHeader />
      <PausedNotice />
      <CartView menu={menu} table={table} />
    </>
  );
}
