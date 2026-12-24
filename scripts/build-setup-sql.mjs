// Joins the migrations and the menu into supabase/setup.sql, for pasting into
// the SQL Editor of a new Supabase project. Run it after changing either:
//   node scripts/build-setup-sql.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

export function buildSetupSql() {
  const files = readdirSync(new URL("../supabase/migrations/", import.meta.url)).filter((f) => f.endsWith(".sql")).sort();
  const menu = JSON.stringify(JSON.parse(read("../data/menu.json")), null, 1);
  if (menu.includes("$menu$")) throw new Error("The menu contains the quoting mark");
  return [
    "-- BREW: цялата база наведнъж, за НОВ проект в Supabase.",
    "-- SQL Editor > New query > постави всичко > Run. Пуска се само веднъж:",
    "-- при грешка или повторно пускане не се променя нищо.",
    "-- Генериран от scripts/build-setup-sql.mjs, не го редактирай на ръка.",
    "",
    "begin;",
    ...files.map((f) => `\n-- ===== ${f} =====\n\n${read(`../supabase/migrations/${f}`).trim()}`),
    `\n-- ===== Меню =====\n\nselect public.seed_menu($menu$${menu}$menu$::jsonb);`,
    "\ncommit;",
    "",
    "-- Очакван резултат: 104 продукта, 10 маси.",
    "select (select count(*) from public.products) as products, (select count(*) from public.venue_tables) as tables;",
    "",
  ].join("\n");
}

if (process.argv[1]?.endsWith("build-setup-sql.mjs")) {
  writeFileSync(new URL("../supabase/setup.sql", import.meta.url), buildSetupSql());
}
