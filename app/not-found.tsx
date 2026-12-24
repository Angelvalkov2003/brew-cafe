import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="heading text-3xl">Тук няма нищо</h1>
      <p className="mt-2 text-lg">Адресът е грешен или поръчката вече е изтрита.</p>
      <Link href="/menu" className="btn mt-6 w-full">Към менюто</Link>
    </main>
  );
}
