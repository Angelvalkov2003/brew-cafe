import type { Metadata } from "next";
import { getAdminMenu } from "@/lib/server/menu";
import { requireStaff } from "@/lib/server/session";
import { ProductForm } from "../product-form";

export const metadata: Metadata = { title: "Нов продукт" };

export default async function NewProductPage() {
  await requireStaff("/admin/products/new");
  const menu = await getAdminMenu();
  return <ProductForm product={null} categories={menu.map(({ id, name }) => ({ id, name }))} />;
}
