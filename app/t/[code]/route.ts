import { redirect } from "next/navigation";
import { rememberTable } from "@/lib/server/tables";

/** The address inside a table's QR code. */
export async function GET(_request: Request, ctx: { params: Promise<{ code: string }> }) {
  redirect((await rememberTable((await ctx.params).code)) ? "/menu" : "/qr-error");
}
