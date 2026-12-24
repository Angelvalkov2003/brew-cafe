import type { Metadata } from "next";
import { isAcceptingOrders } from "@/lib/server/orders";
import { requireStaff } from "@/lib/server/session";
import { AcceptingSwitch } from "./accepting-switch";

export const metadata: Metadata = { title: "Настройки" };

export default async function SettingsPage() {
  await requireStaff("/admin/settings");
  return (
    <>
      <h1 className="heading text-3xl">Настройки</h1>
      <AcceptingSwitch accepting={await isAcceptingOrders()} />
    </>
  );
}
