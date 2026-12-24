import "server-only";
import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { addressGroup } from "../address";
import { rpc } from "./db";
import { knownDevice } from "./session";

/**
 * Guests share the venue's address, so tablets that have signed in before are
 * counted on their own: a guest guessing passwords cannot lock them out.
 * Only a keyed hash is stored, never the address itself.
 */
async function attemptKey() {
  const device = await knownDevice();
  const h = await headers();
  // Vercel sets both headers itself, so a visitor cannot forge them there.
  const address = h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";
  return createHmac("sha256", process.env.SESSION_SECRET ?? "").update(device ? `device:${device}` : addressGroup(address)).digest("hex");
}

/** False after ten attempts in 15 minutes from one address. */
export const beginLogin = async () => rpc<boolean>("begin_login", { p_address_hash: await attemptKey() });

export const clearLogin = async () => rpc<null>("clear_login", { p_address_hash: await attemptKey() });
