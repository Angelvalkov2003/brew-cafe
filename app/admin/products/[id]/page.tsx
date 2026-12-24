import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getAdminMenu } from "@/lib/server/menu";
import { requireStaff } from "@/lib/server/session";
import { ProductForm } from "../product-form";

export const metadata: Metadata = { title: "Продукт" };

export default async function EditProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireStaff(`/admin/products/${id}`);
  const menu = await getAdminMenu();
  const product = menu.flatMap((c) => c.products).find((p) => p.id === id);
  if (!product) notFound();
  return <ProductForm product={product} categories={menu.map(({ id, name }) => ({ id, name }))} />;
}
