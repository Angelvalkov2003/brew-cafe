import type { Metadata } from "next";
import Image from "next/image";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Вход за персонала", robots: { index: false } };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-6 px-4">
      <Image src="/logo.webp" alt="BREW" width={160} height={138} loading="eager" />
      <h1 className="heading text-3xl">Вход за персонала</h1>
      <LoginForm next={typeof next === "string" ? next : ""} />
    </main>
  );
}
