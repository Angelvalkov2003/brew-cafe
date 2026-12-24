"use server";

import { refresh, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { rpc } from "@/lib/server/db";
import { deleteImage, storeImage } from "@/lib/server/images";
import { isStaff } from "@/lib/server/session";
import type { Result } from "@/lib/types";
import { productSchema } from "@/lib/validation";

// Actions can be called directly, so each one checks the session and its input.
async function guard() {
  if (!(await isStaff())) redirect("/login");
}

const id = z.uuid();
const MESSAGES: Record<string, string> = {
  not_found: "Записът вече не съществува. Зареди страницата отново.",
  category_not_found: "Избраната категория вече не съществува.",
  name_taken: "Вече има категория с това име.",
  table_name_taken: "Вече има маса с това име.",
  changed: "Някой промени този продукт, докато го редактираше. Зареди страницата отново и повтори промяната.",
  not_empty: "В категорията има продукти. Първо ги премести в друга.",
};
/** Null when it worked, otherwise a message for the staff. */
type Outcome = string | null;
const outcome = (r: Result): Outcome =>
  r.ok ? null : (MESSAGES[r.error ?? ""] ?? "Промяната не се записа. Опитай пак.");

function menuChanged() {
  updateTag("menu");
  refresh();
}

export async function saveProduct(form: FormData): Promise<Outcome> {
  await guard();
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("product")));
  } catch {
    return "Невалидни данни.";
  }
  const parsed = productSchema.safeParse(raw);
  if (!parsed.success) return "Провери полетата: има липсваща или невалидна стойност.";

  const product = parsed.data;
  const photo = form.get("photo");
  let uploaded: string | null = null;
  if (photo instanceof File && photo.size > 0) {
    uploaded = await storeImage(photo);
    if (!uploaded) return "Файлът не е снимка, която можем да отворим. Опитай с JPG или PNG.";
    product.image_path = uploaded;
  }

  let result: Result & { replaced_image?: string | null };
  try {
    result = await rpc("save_product", { p_product: product });
  } catch (error) {
    if (uploaded) await deleteImage(uploaded);
    throw error;
  }
  if (!result.ok) {
    if (uploaded) await deleteImage(uploaded);
    return outcome(result);
  }
  if (result.replaced_image) await deleteImage(result.replaced_image);
  updateTag("menu");
  redirect("/admin/products");
}

export async function setProductFlag(productId: string, flag: "available" | "promoted", value: boolean) {
  await guard();
  const args = z.tuple([id, z.enum(["available", "promoted"]), z.boolean()]).parse([productId, flag, value]);
  const result = await rpc<Result>("set_product_flag", { p_id: args[0], p_flag: args[1], p_value: args[2] });
  menuChanged();
  return outcome(result);
}

/** Null keeps the current value, so a rename never undoes someone else's switch. */
export async function saveCategory(categoryId: string | null, name: string | null, visible: boolean | null) {
  await guard();
  const parsed = z
    .tuple([id.nullable(), z.string().trim().min(2).max(60).nullable(), z.boolean().nullable()])
    .refine(([row, n, v]) => row !== null || (n !== null && v !== null))
    .safeParse([categoryId, name, visible]);
  if (!parsed.success) return "Името трябва да е между 2 и 60 знака.";
  const [p_id, p_name, p_visible] = parsed.data;
  const result = await rpc<Result>("save_category", { p_id, p_name, p_visible });
  menuChanged();
  return outcome(result);
}

export async function moveCategory(categoryId: string, step: -1 | 1) {
  await guard();
  await rpc("move_category", { p_id: id.parse(categoryId), p_step: step < 0 ? -1 : 1 });
  menuChanged();
}

export async function deleteCategory(categoryId: string) {
  await guard();
  const result = await rpc<Result>("delete_category", { p_id: id.parse(categoryId) });
  menuChanged();
  return outcome(result);
}

export async function setAccepting(value: boolean) {
  await guard();
  await rpc("set_accepting_orders", { p_value: z.boolean().parse(value) });
  refresh();
}

export async function cancelOrder(orderId: string) {
  await guard();
  const result = await rpc<Result>("cancel_order", { p_id: id.parse(orderId) });
  refresh();
  return outcome(result);
}

export async function deleteOldOrders() {
  await guard();
  const { deleted } = await rpc<{ deleted: number }>("delete_old_orders");
  refresh();
  return deleted;
}

export async function saveTable(tableId: string | null, name: string | null, active: boolean | null) {
  await guard();
  const parsed = z
    .tuple([id.nullable(), z.string().trim().min(1).max(40).nullable(), z.boolean().nullable()])
    .refine(([row, n, a]) => row !== null || (n !== null && a !== null))
    .safeParse([tableId, name, active]);
  if (!parsed.success) return "Името трябва да е между 1 и 40 знака.";
  const [p_id, p_name, p_active] = parsed.data;
  const result = await rpc<Result>("save_table", { p_id, p_name, p_active });
  refresh();
  return outcome(result);
}

export async function replaceTableCode(tableId: string) {
  await guard();
  const result = await rpc<Result>("replace_table_code", { p_id: id.parse(tableId) });
  refresh();
  return outcome(result);
}

export async function deleteTable(tableId: string) {
  await guard();
  const result = await rpc<Result>("delete_table", { p_id: id.parse(tableId) });
  refresh();
  return outcome(result);
}
