// Joins the migrations and the menu into supabase/setup.sql, for pasting into
// the SQL Editor of a new Supabase project. Run it after changing either:
//   node scripts/build-setup-sql.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const quote = (s) => `'${s.replaceAll("'", "''")}'`;

function demoCombosSql() {
  const rows = JSON.parse(read("../data/demo-combos.json")).map((c, i) =>
    `  (${[c.name, c.description, c.kitchen, c.bar, c.image].map(quote).join(", ")}, ${c.price_cents}, ${c.alcohol}, ${i + 1})`);
  return [
    "-- Примерни комбота: имената и цените са измислени. Сменят се от Админ > Продукти.",
    "with category as (",
    "  insert into public.categories (name, sort_order)",
    "  select 'Комбота', coalesce(min(sort_order), 1) - 1 from public.categories returning id",
    ")",
    "insert into public.products (category_id, name, description, kitchen_part, bar_part, image_path,",
    "  price_cents, contains_alcohol, sort_order, station, combo, review_note)",
    "select category.id, d.*, 'both', true, 'Примерно комбо: името и цената са измислени.'",
    "from category, (values",
    rows.join(",\n"),
    ") as d;",
  ].join("\n");
}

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
    `\n-- ===== Комбота =====\n\n${demoCombosSql()}`,
    "\ncommit;",
    "",
    "-- Очакван резултат: 109 продукта (5 от тях примерни комбота), 10 маси.",
    "select (select count(*) from public.products) as products, (select count(*) from public.venue_tables) as tables;",
    "",
  ].join("\n");
}

/** For the database already in use: the combos migration and a few made-up combos. */
export function buildCombosSql() {
  return [
    "-- BREW: добавя Комбота към базата, която вече работи.",
    "-- SQL Editor > New query > постави всичко > Run. Пуска се веднъж; при грешка не променя нищо.",
    "-- Генериран от scripts/build-setup-sql.mjs, не го редактирай на ръка.",
    "",
    "begin;",
    "",
    read("../supabase/migrations/20261224050000_combos.sql").trim(),
    "",
    demoCombosSql(),
    "",
    "commit;",
    "",
    "-- Очакван резултат: 5.",
    "select count(*) as combos from public.products where combo;",
    "",
  ].join("\n");
}

if (process.argv[1]?.endsWith("build-setup-sql.mjs")) {
  writeFileSync(new URL("../supabase/setup.sql", import.meta.url), buildSetupSql());
  writeFileSync(new URL("../supabase/add-combos.sql", import.meta.url), buildCombosSql());
}
