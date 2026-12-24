import type { Metadata } from "next";
import { StationScreen } from "@/components/station-screen";
import { getLiveConfig } from "@/lib/server/live";
import { getStationOrders } from "@/lib/server/orders";
import { requireStaff } from "@/lib/server/session";

export const metadata: Metadata = { title: "Кухня", robots: { index: false } };

export default async function KitchenPage() {
  await requireStaff("/kitchen");
  const [initial, live] = await Promise.all([getStationOrders("kitchen"), getLiveConfig()]);
  return <StationScreen station="kitchen" initial={initial} live={live} />;
}
