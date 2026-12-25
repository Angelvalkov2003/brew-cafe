"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Glows softly while there are combos to see. */
export function CombosLink({ promote }: { promote: boolean }) {
  const glow = usePathname() !== "/combos" && promote;
  return <Link href="/combos" className={`block py-2 hover:text-olive-light ${glow ? "glow" : ""}`}>Комбота</Link>;
}
