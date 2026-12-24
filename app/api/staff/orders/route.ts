import type { NextRequest } from "next/server";
import { fail, readOwnJson } from "@/lib/server/http";
import { createStaffOrder, getStationOrders } from "@/lib/server/orders";
import { isStaff } from "@/lib/server/session";
import { staffOrderSchema, stationSchema } from "@/lib/validation";

export async function GET(request: NextRequest) {
  if (!(await isStaff())) return fail(401, "unauthorized");
  const station = stationSchema.safeParse(request.nextUrl.searchParams.get("station"));
  if (!station.success) return fail(400, "invalid");
  return Response.json(await getStationOrders(station.data), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!(await isStaff())) return fail(401, "unauthorized");
  const parsed = staffOrderSchema.safeParse(await readOwnJson(request));
  if (!parsed.success) return fail(400, "invalid");
  const result = await createStaffOrder(parsed.data);
  return Response.json(result, { status: result.ok ? 200 : 409 });
}
