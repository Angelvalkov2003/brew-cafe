// Loads data/menu.json into Supabase. Safe to run again. Usage: npm run db:seed
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: key } = process.env;
if (!url || !key) {
  console.error("Липсват NEXT_PUBLIC_SUPABASE_URL и SUPABASE_SECRET_KEY в .env");
  process.exit(1);
}
const menu = JSON.parse(await readFile(new URL("../data/menu.json", import.meta.url), "utf8"));
const { data, error } = await createClient(url, key, { auth: { persistSession: false } }).rpc(
  "seed_menu",
  { p_menu: menu },
);
if (error) {
  console.error("Зареждането не успя:", error.message);
  process.exit(1);
}
console.log(`Добавени: ${data.added}, общо продукти: ${data.total}`);
