"use client";

export default function ErrorPage() {
  return (
    <main className="mx-auto max-w-md px-4 py-24 text-center">
      <h1 className="heading text-3xl">Нещо се обърка</h1>
      <p className="mt-2 text-lg">Опитай пак. Ако не стане, поръчай на бара или на 089 888 3828.</p>
      <button type="button" className="btn mt-6 w-full" onClick={() => window.location.reload()}>Зареди отново</button>
    </main>
  );
}
