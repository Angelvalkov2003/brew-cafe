import { isAcceptingOrders } from "@/lib/server/orders";

export async function PausedNotice() {
  if (await isAcceptingOrders()) return null;
  return (
    <p role="status" className="mx-auto max-w-3xl px-4 py-3 text-lg font-semibold text-[#e0b030]">
      В момента не приемаме поръчки от сайта. Обади се на{" "}
      <a href="tel:+359898883828" className="underline">089 888 3828</a> или попитай на бара.
    </p>
  );
}
