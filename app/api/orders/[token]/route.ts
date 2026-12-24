import { fail } from "@/lib/server/http";
import { getOrderStatus } from "@/lib/server/orders";

export async function GET(_request: Request, ctx: { params: Promise<{ token: string }> }) {
  const order = await getOrderStatus((await ctx.params).token);
  if (!order) return fail(404, "not_found");
  return Response.json(order, { headers: { "Cache-Control": "no-store" } });
}
