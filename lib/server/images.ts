import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { getSupabase } from "./db";

const LOCAL = path.join(process.cwd(), "public", "local-images");
const FORMATS = ["jpeg", "png", "webp", "heif"];

/** Null only on the throwaway local database, where photos go to a local folder. */
function getCloudinary() {
  const value = process.env.CLOUDINARY_URL;
  if (value) {
    const { hostname, username, password } = new URL(value);
    return { cloud: hostname, key: username, secret: decodeURIComponent(password) };
  }
  // Otherwise the shared menu would point at files on one computer.
  if (getSupabase() || process.env.NODE_ENV === "production") throw new Error("CLOUDINARY_URL is missing");
  return null;
}

type Cloudinary = NonNullable<ReturnType<typeof getCloudinary>>;

/** Cloudinary signs the sorted parameters, without the file and the key. */
async function callCloudinary(account: Cloudinary, action: "upload" | "destroy", params: Record<string, string>, file?: Buffer) {
  const signed: Record<string, string> = { ...params, timestamp: String(Math.floor(Date.now() / 1000)) };
  const text = Object.keys(signed).sort().map((k) => `${k}=${signed[k]}`).join("&");
  const body = new FormData();
  for (const [k, v] of Object.entries(signed)) body.set(k, v);
  body.set("api_key", account.key);
  body.set("signature", createHash("sha1").update(text + account.secret).digest("hex"));
  if (file) body.set("file", new Blob([new Uint8Array(file)], { type: "image/webp" }), "photo.webp");

  const response = await fetch(`https://api.cloudinary.com/v1_1/${account.cloud}/image/${action}`, {
    method: "POST",
    body,
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const reply = await response.json().catch(() => null);
    throw new Error(`Cloudinary ${action} failed: ${response.status} ${reply?.error?.message ?? ""}`);
  }
}

const publicId = (name: string) => `brew/${path.basename(name, ".webp")}`;

/** Re-encodes an upload, which also drops location data, and stores it. Null: not a usable image. */
export async function storeImage(file: File): Promise<string | null> {
  let webp: Buffer;
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 50_000_000 });
    if (!FORMATS.includes((await image.metadata()).format)) return null;
    webp = await image
      .rotate()
      .resize(1200, 1600, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    return null;
  }

  const name = `${randomUUID()}.webp`;
  const cloudinary = getCloudinary();
  if (cloudinary) {
    await callCloudinary(cloudinary, "upload", { public_id: publicId(name) }, webp);
  } else {
    await mkdir(LOCAL, { recursive: true });
    await writeFile(path.join(LOCAL, name), webp);
  }
  return name;
}

/** A leftover file is harmless, so failing to delete one never fails the save. */
export async function deleteImage(name: string) {
  try {
    const cloudinary = getCloudinary();
    if (cloudinary) await callCloudinary(cloudinary, "destroy", { public_id: publicId(name), invalidate: "true" });
    else await rm(path.join(LOCAL, path.basename(name)), { force: true });
  } catch (error) {
    console.error("Could not delete image", name, error);
  }
}
