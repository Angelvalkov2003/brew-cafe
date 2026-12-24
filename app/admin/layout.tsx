import type { Metadata } from "next";
import { logout } from "@/app/login/actions";
import { AdminNav } from "@/components/admin/nav";

export const metadata: Metadata = {
  title: { default: "Админ", template: "%s | BREW админ" },
  robots: { index: false },
};

// Every page below calls requireStaff itself: a layout does not run again on navigation.
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-ink">
      <header className="print:hidden border-b border-line bg-panel">
        <div className="mx-auto flex max-w-5xl items-center gap-4 pr-4">
          <AdminNav />
          <form action={logout} className="ml-auto shrink-0">
            <button className="cursor-pointer py-3 text-lg underline">Изход</button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 pt-6 pb-24">{children}</main>
    </div>
  );
}
