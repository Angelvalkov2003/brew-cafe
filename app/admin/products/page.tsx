import type { Metadata } from "next";
import Link from "next/link";
import { getAdminMenu } from "@/lib/server/menu";
import { requireStaff } from "@/lib/server/session";
import { ProductList } from "./product-list";

export const metadata: Metadata = { title: "Продукти" };

export default async function ProductsPage() {
  await requireStaff("/admin/products");
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="heading text-3xl">Продукти</h1>
        <Link href="/admin/products/new" className="btn">Нов продукт</Link>
      </div>
      <ProductList menu={await getAdminMenu()} />
    </>
  );
}
