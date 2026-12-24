"use server";

import { redirect } from "next/navigation";
import { beginLogin, clearLogin } from "@/lib/server/login-limit";
import { endStaffSession, passwordMatches, startStaffSession } from "@/lib/server/session";

const STAFF_PAGE = /^\/(kitchen|bar|admin(\/[a-z0-9-]+)*)$/;

export async function login(_state: string | null, form: FormData): Promise<string | null> {
  const password = form.get("password");
  if (!(await beginLogin())) return "Твърде много грешни опити. Опитай пак след 15 минути.";
  if (typeof password !== "string" || !passwordMatches(password)) return "Грешна парола.";
  await clearLogin();
  await startStaffSession();
  const next = String(form.get("next"));
  redirect(STAFF_PAGE.test(next) ? next : "/admin/orders");
}

export async function logout() {
  await endStaffSession();
  redirect("/login");
}
