import type { Metadata } from "next";
import { getAdminMenu } from "@/lib/server/menu";
import { requireStaff } from "@/lib/server/session";
import { CategoryList } from "./category-list";

export const metadata: Metadata = { title: "Категории" };

export default async function CategoriesPage() {
  await requireStaff("/admin/categories");
  const menu = await getAdminMenu();
  return (
    <>
      <h1 className="heading text-3xl">Категории</h1>
      <CategoryList
        categories={menu.map(({ id, name, visible, products }) => ({ id, name, visible, count: products.length }))}
      />
    </>
  );
}
