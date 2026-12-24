import "server-only";
import type { LiveConfig } from "../types";
import { rpc } from "./db";

/** For signed-in staff pages only. Null means the screens rely on frequent checks. */
export async function getLiveConfig(): Promise<LiveConfig | null> {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    (process.env.NODE_ENV !== "production" && process.env.LOCAL_REALTIME_URL);
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return { url, key, topic: await rpc<string>("get_signal_topic") };
}
