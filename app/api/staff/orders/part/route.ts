import { fail, readOwnJson } from "@/lib/server/http";
import { dismissCancelled, setPartDone } from "@/lib/server/orders";
import { isStaff } from "@/lib/server/session";
import { partSchema } from "@/lib/validation";

export async function POST(request: Request) {
  if (!(await isStaff())) return fail(401, "unauthorized");
  const parsed = partSchema.safeParse(await readOwnJson(request));
  if (!parsed.success) return fail(400, "invalid");
  const { order_id, station, action } = parsed.data;
  const result =
    action === "dismiss"
      ? await dismissCancelled(order_id, station)
      : await setPartDone(order_id, station, action === "done");
  return Response.json(result, { status: result.ok ? 200 : 409 });
}
