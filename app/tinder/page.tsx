import type { Metadata } from "next";
import { connection } from "next/server";
import { Deck } from "@/components/deck";
import { PausedNotice } from "@/components/paused-notice";
import { SiteHeader } from "@/components/site-header";
import { tinderDeck } from "@/lib/deck";
import { getMenu } from "@/lib/server/menu";

export const metadata: Metadata = { title: "TinderFood" };

export default async function TinderPage() {
  await connection();
  return (
    <div className="flex h-dvh min-h-[34rem] flex-col overflow-hidden">
      <SiteHeader />
      <PausedNotice />
      <Deck title="TinderFood" products={tinderDeck(await getMenu())} />
    </div>
  );
}
