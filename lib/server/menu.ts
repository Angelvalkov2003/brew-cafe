import "server-only";
import { unstable_cache } from "next/cache";
import type { AdminCategory, MenuCategory } from "../types";
import { rpc } from "./db";

/** Current menu, for the cart, where prices must not be stale. */
export const getFreshMenu = () => rpc<MenuCategory[]>("get_menu");

const getCachedMenu = unstable_cache(
  getFreshMenu,
  ["menu", process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""],
  { tags: ["menu"], revalidate: 60 },
);

/**
 * Menu for browsing. The admin panel expires the "menu" tag on every change.
 * Not cached in development: the cache is kept on disk and outlives a local database.
 */
export const getMenu = process.env.NODE_ENV === "production" ? getCachedMenu : getFreshMenu;

/** Everything, including hidden products and categories. */
export const getAdminMenu = () => rpc<AdminCategory[]>("get_admin_menu");
