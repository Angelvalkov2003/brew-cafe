import type { Metadata } from "next";
import { connection } from "next/server";
import { Deck } from "@/components/deck";
import { PausedNotice } from "@/components/paused-notice";
import { SiteHeader } from "@/components/site-header";
import { swipeDeck } from "@/lib/deck";
import { getMenu } from "@/lib/server/menu";

export const metadata: Metadata = { title: "Комбота" };

export default async function CombosPage() {
  await connection();
  return (
    <div className="flex h-dvh min-h-[34rem] flex-col overflow-hidden">
      <SiteHeader />
      <PausedNotice />
      <Deck title="Комбота" products={swipeDeck(await getMenu())} />
    </div>
  );
}
