import type { Metadata } from "next";
import { getFreshMenu } from "@/lib/server/menu";
import { requireStaff } from "@/lib/server/session";
import { getTables } from "@/lib/server/tables";
import { StaffOrder } from "./staff-order";

export const metadata: Metadata = { title: "Нова поръчка" };

export default async function NewOrderPage() {
  await requireStaff("/admin/orders/new");
  const [menu, tables] = await Promise.all([getFreshMenu(), getTables()]);
  return (
    <StaffOrder menu={menu} tables={tables.filter((t) => t.active).map(({ id, name }) => ({ id, name }))} />
  );
}
