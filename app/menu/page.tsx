import type { Metadata } from "next";
import { connection } from "next/server";
import { PausedNotice } from "@/components/paused-notice";
import { SiteHeader } from "@/components/site-header";
import { getMenu } from "@/lib/server/menu";
import { MenuView } from "./menu-view";

export const metadata: Metadata = { title: "Меню" };

export default async function MenuPage() {
  await connection();
  return (
    <>
      <SiteHeader />
      <PausedNotice />
      <MenuView menu={await getMenu()} />
    </>
  );
}
