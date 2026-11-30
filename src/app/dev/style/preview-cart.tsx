"use client";

/**
 * Preview only: a pretend cart for the samples on /dev/style, so the real add controls (tile, product page)
 * can be tried without a session or a database. It keeps quantities in memory, calls no Server Action and
 * never opens the drawer. The real one is CartProvider (buyer layout).
 */
import { useMemo, useState, type ReactNode } from "react";
import {
  CartContext,
  type CartApi,
} from "@/components/domain/cart/cart-context";

const EMPTY_VIEW: CartApi["view"] = {
  groups: [],
  unavailableLines: [],
  lineCount: 0,
  totalCents: 0,
};

export function PreviewCart({ children }: { children: ReactNode }) {
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const api = useMemo<CartApi>(() => {
    const put = (productId: string, quantity: number) => {
      setQuantities((all) => ({ ...all, [productId]: quantity }));
      return Promise.resolve(null);
    };
    return {
      view: EMPTY_VIEW,
      quantityOf: (productId) => quantities[productId] ?? 0,
      add: (productId, quantity) =>
        put(productId, (quantities[productId] ?? 0) + quantity),
      setQuantity: put,
      remove: (productId) => put(productId, 0),
      drawer: { open: false, addedProductId: null },
      closeDrawer: () => {},
    };
  }, [quantities]);
  return <CartContext.Provider value={api}>{children}</CartContext.Provider>;
}
