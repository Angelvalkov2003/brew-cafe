import { fail } from "@/lib/server/http";
import { isStaff } from "@/lib/server/session";
import { getSiteOrigin, getTables, qrPng } from "@/lib/server/tables";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isStaff())) return fail(401, "unauthorized");
  const { id } = await ctx.params;
  const [origin, tables] = await Promise.all([getSiteOrigin(), getTables()]);
  const table = tables.find((t) => t.id === id);
  if (!origin || !table) return fail(404, "not_found");
  return new Response(new Uint8Array(await qrPng(origin, table)), {
    headers: {
      "Content-Type": "image/png",
      "Content-Disposition": `attachment; filename="qr.png"; filename*=UTF-8''${encodeURIComponent(`QR ${table.name}.png`)}`,
      "Cache-Control": "no-store",
    },
  });
}
