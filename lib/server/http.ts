import "server-only";

export const fail = (status: number, error: string) =>
  Response.json({ ok: false, error }, { status });

/** Reads a JSON body from our own pages only; null when it is anything else. */
export async function readOwnJson(request: Request): Promise<unknown> {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const type = request.headers.get("content-type") ?? "";
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== host) return null;
  if (!type.startsWith("application/json")) return null;
  const body = await request.text();
  if (body.length > 50_000) return null;
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}
