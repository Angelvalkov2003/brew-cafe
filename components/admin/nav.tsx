"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  ["/admin/orders", "Поръчки"],
  ["/admin/orders/new", "Нова поръчка"],
  ["/admin/products", "Продукти"],
  ["/admin/categories", "Категории"],
  ["/admin/tables", "Маси"],
  ["/admin/settings", "Настройки"],
  ["/kitchen", "Кухня"],
  ["/bar", "Бар"],
];

export function AdminNav() {
  const path = usePathname();
  const current = LINKS.map(([href]) => href)
    .filter((href) => path === href || path.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];
  return (
    <nav aria-label="Админ" className="flex min-w-0 overflow-x-auto [scrollbar-width:none]">
      {LINKS.map(([href, label]) => (
        <Link
          key={href}
          href={href}
          aria-current={current === href ? "page" : undefined}
          className="shrink-0 border-b-3 border-transparent px-4 py-3.5 text-lg font-semibold text-muted hover:text-paper aria-[current]:border-olive aria-[current]:text-paper"
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
