import { z } from "zod";

export const LIMITS = { perLine: 20, perOrder: 50, note: 200, place: 80, name: 40 };

const text = (max: number) => z.string().trim().min(2).max(max);

export const orderSchema = z.object({
  request_id: z.uuid(),
  place: z.discriminatedUnion("type", [
    z.object({ type: z.literal("table"), table_id: z.uuid() }),
    z.object({ type: z.literal("text"), label: text(LIMITS.place) }),
    z.object({ type: z.literal("bar"), name: text(LIMITS.name) }),
  ]),
  age_confirmed: z.boolean(),
  expected_total_cents: z.number().int().nonnegative(),
  items: z
    .array(
      z.object({
        product_id: z.uuid(),
        option_id: z.uuid().nullable(),
        quantity: z.number().int().min(1).max(LIMITS.perLine),
        note: z.string().trim().max(LIMITS.note).nullable(),
      }),
    )
    .min(1)
    .max(LIMITS.perOrder),
});

export type OrderInput = z.infer<typeof orderSchema>;

export const stationSchema = z.enum(["kitchen", "bar"]);

export const partSchema = z.object({
  order_id: z.uuid(),
  station: stationSchema,
  action: z.enum(["done", "undo", "dismiss"]),
});

export const staffOrderSchema = z.object({
  request_id: orderSchema.shape.request_id,
  place: orderSchema.shape.place,
  items: orderSchema.shape.items,
});

export type StaffOrderInput = z.infer<typeof staffOrderSchema>;

const cents = z.number().int().min(0).max(1_000_000);
const optionalText = (max: number) =>
  z.string().trim().max(max).transform((s) => s || null).nullable();

export const productSchema = z
  .object({
  id: z.uuid().nullable(),
  version: z.number().int().nullable(),
  category_id: z.uuid(),
  name: z.string().trim().min(2).max(80),
  amount: optionalText(30),
  description: optionalText(400),
  allergens: optionalText(200),
  price_cents: cents,
  station: z.enum(["kitchen", "bar", "both"]),
  combo: z.boolean(),
  kitchen_part: optionalText(60),
  bar_part: optionalText(60),
  image_path: z.string().regex(/^[0-9a-f-]{36}\.webp$/).nullable(),
  promoted: z.boolean(),
  available: z.boolean(),
  visible: z.boolean(),
  contains_alcohol: z.boolean(),
  sort_order: z.number().int().min(0).max(9999).nullable(),
  review_note: optionalText(400),
  options: z
    .array(
      z.object({
        id: z.uuid().nullable(),
        name: z.string().trim().min(1).max(60),
        price_cents: cents,
        available: z.boolean(),
      }),
    )
    .max(30),
  })
  .refine((p) => p.station !== "both" || (p.kitchen_part && p.bar_part));

export type ProductInput = z.infer<typeof productSchema>;
