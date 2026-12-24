import type { Metadata } from "next";
import { StationScreen } from "@/components/station-screen";
import { getLiveConfig } from "@/lib/server/live";
import { getStationOrders } from "@/lib/server/orders";
import { requireStaff } from "@/lib/server/session";

export const metadata: Metadata = { title: "Бар", robots: { index: false } };

export default async function BarPage() {
  await requireStaff("/bar");
  const [initial, live] = await Promise.all([getStationOrders("bar"), getLiveConfig()]);
  return <StationScreen station="bar" initial={initial} live={live} />;
}
