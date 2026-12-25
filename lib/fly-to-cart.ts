/** Marks the cart button that additions fly into: <Link {...CART_TARGET}>. */
export const CART_TARGET = { "data-cart": "" };

const POP = [
  { scale: "1", boxShadow: "0 0 0 0 rgb(174 187 69 / 0.8)" },
  { scale: "0.9", offset: 0.2 },
  { scale: "1.1", offset: 0.5 },
  { scale: "1", boxShadow: "0 0 0 16px rgb(174 187 69 / 0)" },
];

/** Decoration after something was added: the button pops, "+1" flies over, the cart shakes. */
export function flyToCart(from: Element | null) {
  if (!from || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const start = from.getBoundingClientRect();
  // One frame later the cart button exists, also after the very first product.
  requestAnimationFrame(() => {
    from.animate(POP, { duration: 420, easing: "ease-out" });
    const cart = document.querySelector("[data-cart]");
    if (!cart) return;
    const end = (cart.querySelector("svg") ?? cart).getBoundingClientRect();
    const x = end.left + end.width / 2 - (start.left + start.width / 2);
    const y = end.top + end.height / 2 - (start.top + start.height / 2);

    // Two layers with their own timing bend the path into an arc.
    const outer = document.createElement("div");
    const ball = document.createElement("div");
    outer.className = "cart-flight";
    outer.ariaHidden = "true";
    outer.style.left = `${start.left + start.width / 2}px`;
    outer.style.top = `${start.top + start.height / 2}px`;
    ball.textContent = "+1";
    outer.append(ball);
    document.body.append(outer);

    const duration = 620;
    outer.animate({ transform: ["none", `translateX(${x}px)`] }, { duration, easing: "ease-in-out", fill: "forwards" });
    const flight = ball.animate(
      [{ transform: "scale(0.4)" }, { transform: `translateY(${y}px) scale(0.6)` }],
      { duration, easing: "cubic-bezier(0.5, -0.5, 0.75, 1)", fill: "forwards" },
    );
    flight.onfinish = () => {
      outer.remove();
      cart.animate(POP.map(({ scale, ...frame }) => ({ ...frame, scale: String(1 + (Number(scale) - 1) * 0.4) })), { duration: 420, easing: "ease-out" });
      cart.querySelector("svg")?.animate({ rotate: ["0deg", "-22deg", "16deg", "-8deg", "0deg"] }, { duration: 520, easing: "ease-out" });
    };
  });
}
