"use client";

/**
 * Keeps the cart page and the cart state (CartProvider) telling the same story (D8-A1). Renders nothing.
 *
 * The page's lines and amounts are read on the SERVER (amounts with VAT can only be computed there, rule 7);
 * the header count, the drawer and every stepper draw from the provider in the browser. Two directions:
 *
 *   server → browser   a fresh server read (`view`, a new object on every render of the page) replaces the
 *                      provider's cart — it may hold another member's changes.
 *   browser → server   a cart action answered (the provider's cart is a different object than the page was
 *                      rendered from) → the page is rendered again (`router.refresh()`), which brings the new
 *                      lines and amounts — and a new `view`, which ends the round.
 */
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import type { CartView } from "@/lib/schemas/cart";
import { useCart } from "./cart-context";

export function CartPageSync({ view }: { view: CartView }) {
  const router = useRouter();
  const { view: current, replace } = useCart();
  const synced = useRef<CartView | null>(null);

  useEffect(() => {
    if (synced.current !== view) {
      synced.current = view;
      if (current !== view) replace(view);
      return;
    }
    if (current !== view) router.refresh();
  }, [view, current, replace, router]);

  return null;
}
