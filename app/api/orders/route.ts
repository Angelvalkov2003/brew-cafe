import { cookies } from "next/headers";
import { z } from "zod";
import { fail, readOwnJson } from "@/lib/server/http";
import { createCustomerOrder } from "@/lib/server/orders";
import { getScannedTable } from "@/lib/server/tables";
import { orderSchema } from "@/lib/validation";

export async function POST(request: Request) {
  const parsed = orderSchema.safeParse(await readOwnJson(request));
  if (!parsed.success) return fail(400, "invalid");

  // A customer may only order for the table this phone has scanned.
  const { place } = parsed.data;
  if (place.type === "table" && (await getScannedTable())?.id !== place.table_id) {
    return fail(409, "table_expired");
  }

  const jar = await cookies();
  const known = z.uuid().safeParse(jar.get("brew_device")?.value);
  const deviceId = known.success ? known.data : crypto.randomUUID();
  if (!known.success) {
    jar.set("brew_device", deviceId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 180 * 24 * 60 * 60,
    });
  }

  const result = await createCustomerOrder(parsed.data, deviceId);
  const status = result.ok ? 200 : result.error === "too_many_orders" ? 429 : 409;
  return Response.json(result, { status });
}
