import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SiteHeader } from "@/components/site-header";
import { getOrderStatus } from "@/lib/server/orders";
import { OrderView } from "./order-view";

export const metadata: Metadata = {
  title: "Поръчка",
  robots: { index: false },
  referrer: "no-referrer",
};

export default async function OrderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const order = await getOrderStatus(token);
  if (!order) notFound();
  return (
    <>
      <SiteHeader />
      <OrderView token={token} initial={order} />
    </>
  );
}
