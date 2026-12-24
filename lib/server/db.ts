import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let supabase: SupabaseClient | undefined;

/** Null means local development without keys. Production always needs them. */
export function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (url && key) {
    supabase ??= createClient(url, key, { auth: { persistSession: false } });
    return supabase;
  }
  if (process.env.NODE_ENV === "production" || url || key) {
    throw new Error("Set both NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY");
  }
  return null;
}

/** Every database access is one of the SQL functions in supabase/migrations. */
export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const client = getSupabase();
  if (client) {
    const { data, error } = await client.rpc(fn, args);
    if (error) throw new Error(`Database call ${fn} failed: ${error.message}`);
    return data as T;
  }
  if (process.env.NODE_ENV !== "production") {
    const { localRpc } = await import("./local-db");
    return (await localRpc(fn, args)) as T;
  }
  throw new Error("No database");
}
