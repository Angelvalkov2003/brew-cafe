import "server-only";
import { cookies, headers } from "next/headers";
import QRCode from "qrcode";
import { cache } from "react";
import type { ScannedTable, VenueTable } from "../types";
import { rpc } from "./db";

const COOKIE = "brew_table";
const HOURS = 4;

const tableByCode = async (code: string) =>
  /^[0-9a-f]{32}$/.test(code) ? rpc<ScannedTable | null>("get_table_by_code", { p_code: code }) : null;

/**
 * Remembers a scanned table for a few hours. The cookie keeps the random code
 * itself, so replacing or switching off a code also stops phones that used it.
 */
export async function rememberTable(code: string) {
  if (!(await tableByCode(code))) return false;
  (await cookies()).set(COOKIE, code, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: HOURS * 60 * 60,
  });
  return true;
}

export const getScannedTable = cache(async () => {
  const code = (await cookies()).get(COOKIE)?.value;
  return code ? tableByCode(code) : null;
});

export const getTables = () => rpc<VenueTable[]>("get_tables");

/** Where QR codes lead. Production needs SITE_URL: a printed code cannot be corrected. */
export async function getSiteOrigin() {
  const url = process.env.SITE_URL;
  if (url && URL.canParse(url) && /^https?:$/.test(new URL(url).protocol)) return new URL(url).origin;
  if (process.env.NODE_ENV === "production") return null;
  return `http://${(await headers()).get("host")}`;
}

const qrOptions = { errorCorrectionLevel: "Q", margin: 4 } as const;
const tableUrl = (origin: string, table: VenueTable) => `${origin}/t/${table.code}`;

export async function qrSvg(origin: string, table: VenueTable) {
  const svg = await QRCode.toString(tableUrl(origin, table), { ...qrOptions, type: "svg" });
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const qrPng = (origin: string, table: VenueTable) =>
  QRCode.toBuffer(tableUrl(origin, table), { ...qrOptions, width: 1200 });
