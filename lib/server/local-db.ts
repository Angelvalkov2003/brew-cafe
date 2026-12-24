import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

// A development and test stand-in for Supabase: the same migrations and roles
// on an embedded Postgres. LOCAL_DB_DIR=memory:// keeps nothing on disk.

export async function openLocalDb(dir: string) {
  const db = await PGlite.create(dir);
  await db.exec(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'service_role') then
        create role anon nologin;
        create role authenticated nologin;
        create role service_role nologin bypassrls;
      end if;
    end $$;
    create schema if not exists local;
    create table if not exists local.migrations (name text primary key);
  `);

  const folder = path.join(process.cwd(), "supabase", "migrations");
  for (const name of (await readdir(folder)).filter((f) => f.endsWith(".sql")).sort()) {
    const done = await db.query("select 1 from local.migrations where name = $1", [name]);
    if (done.rows.length) continue;
    const sql = await readFile(path.join(folder, name), "utf8");
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query("insert into local.migrations values ($1)", [name]);
    });
  }

  const menu = await readFile(path.join(process.cwd(), "data", "menu.json"), "utf8");
  await db.exec("set role service_role");
  await db.query("select seed_menu($1::jsonb)", [menu]);
  return db;
}

// One instance per process, kept across hot reloads.
const shared = globalThis as unknown as { brewLocalDb?: Promise<PGlite> };

export async function localRpc(fn: string, args: Record<string, unknown>) {
  shared.brewLocalDb ??= openLocalDb(process.env.LOCAL_DB_DIR ?? ".local-db");
  const db = await shared.brewLocalDb;
  const names = Object.keys(args);
  if (![fn, ...names].every((n) => /^[a-z_]+$/.test(n))) throw new Error("Bad function name");
  const params = names.map((n, i) => `${n} => $${i + 1}`).join(", ");
  const { rows } = await db.query<{ result: unknown }>(
    `select ${fn}(${params}) as result`,
    Object.values(args),
  );
  return rows[0].result;
}
