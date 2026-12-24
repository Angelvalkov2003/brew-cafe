"use client";

import { useActionState } from "react";
import { login } from "./actions";

export function LoginForm({ next }: { next: string }) {
  const [error, action, pending] = useActionState(login, null);
  return (
    <form action={action} className="w-full">
      <input type="hidden" name="next" value={next} />
      <label className="block">
        <span className="text-lg font-semibold">Парола</span>
        <input className="field mt-1" type="password" name="password" required autoComplete="current-password" />
      </label>
      {error && <p role="alert" className="mt-3 text-lg text-danger">{error}</p>}
      <button className="btn mt-4 w-full" disabled={pending}>{pending ? "Влизане…" : "Влез"}</button>
    </form>
  );
}
