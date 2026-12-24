import "server-only";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { getSupabase } from "./db";

const BUCKET = "products";
const LOCAL = path.join(process.cwd(), "public", "local-images");
const FORMATS = ["jpeg", "png", "webp", "heif"];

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
  const supabase = getSupabase();
  if (supabase) {
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(name, webp, { contentType: "image/webp", cacheControl: "31536000" });
    if (error) throw new Error(`Image upload failed: ${error.message}`);
  } else {
    await mkdir(LOCAL, { recursive: true });
    await writeFile(path.join(LOCAL, name), webp);
  }
  return name;
}

/** A leftover file is harmless, so failing to delete one never fails the save. */
export async function deleteImage(name: string) {
  try {
    const supabase = getSupabase();
    if (supabase) {
      const { error } = await supabase.storage.from(BUCKET).remove([name]);
      if (error) throw error;
    } else {
      await rm(path.join(LOCAL, path.basename(name)), { force: true });
    }
  } catch (error) {
    console.error("Could not delete image", name, error);
  }
}
