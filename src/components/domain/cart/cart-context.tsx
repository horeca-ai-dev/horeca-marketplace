"use client";

/**
 * The buyer's cart in the browser (D8-A1): the `CartView` every cart control draws from, and the three writes.
 *
 * Why a provider: the buyer layout reads the cart ONCE (`getCart`), and a layout is not rendered again on
 * navigation inside its area — so the header count, the tiles' quantities and the drawer need one place that
 * holds the cart between pages. Every cart action answers the whole cart after the change; that answer
 * replaces the view here. Nothing is calculated in the browser (rule 7): all amounts come from the server.
 *
 * `add` / `setQuantity` / `remove` answer `null` when it worked, or the message key to show next to the control
 * the buyer used (src/lib/cart/errors.ts). A session that ended sends the user to the login page.
 *
 * Answers can arrive out of order when two lines change at once; each answer is the whole cart, so only the
 * answer to the LATEST request sent may replace the view.
 */
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { loadPage } from "@/lib/auth/load-page";
import { mapCartActionError, type CartErrorKey } from "@/lib/cart/errors";
import type { CartView } from "@/lib/schemas/cart";
import {
  addCartItemAction,
  removeCartItemAction,
  updateCartItemAction,
} from "@/server/actions/cart";
import { CartDrawer } from "./cart-drawer";

export type CartApi = {
  view: CartView;
  /** The quantity of the product's line; 0 when it is not in the cart. */
  quantityOf: (productId: string) => number;
  /** ADDS to the product's line and opens the drawer. */
  add: (productId: string, quantity: number) => Promise<CartErrorKey | null>;
  /** SETS the product's line to this quantity. */
  setQuantity: (
    productId: string,
    quantity: number,
  ) => Promise<CartErrorKey | null>;
  remove: (productId: string) => Promise<CartErrorKey | null>;
  /** Takes a cart the SERVER just read (the cart page) — it may hold another member's changes. */
  replace: (view: CartView) => void;
  /**
   * The drawer that slides in after an add, and the product added last — named in the drawer, and where the
   * focus returns when it closes (so it is kept after closing).
   */
  drawer: { open: boolean; addedProductId: string | null };
  closeDrawer: () => void;
};

/** Exported for /dev/style, which draws the cart controls over a pretend cart. Everything else uses `useCart`. */
export const CartContext = createContext<CartApi | null>(null);

export function useCart(): CartApi {
  const cart = useContext(CartContext);
  if (!cart) throw new Error("useCart() needs a <CartProvider> above it");
  return cart;
}

type ActionResult =
  | {
      data?: CartView;
      validationErrors?: unknown;
      serverError?: { code: string };
    }
  | undefined;

const CLOSED = { open: false, addedProductId: null } as const;

export function CartProvider({
  initial,
  children,
}: {
  /** The cart as the buyer layout read it. */
  initial: CartView;
  children: ReactNode;
}) {
  const [view, setView] = useState(initial);
  const [drawer, setDrawer] = useState<CartApi["drawer"]>(CLOSED);
  const sent = useRef(0);

  const run = useCallback(
    async (call: () => Promise<ActionResult>): Promise<CartErrorKey | null> => {
      const request = ++sent.current;
      const result = await call().catch(() => undefined);
      if (result?.data) {
        if (request === sent.current) setView(result.data);
        return null;
      }
      const failure = mapCartActionError(result);
      if (failure.kind === "unauthenticated") {
        loadPage("/prijava");
        // The page is leaving: the control stays "pending" instead of flashing an error.
        return new Promise<never>(() => {});
      }
      return failure.key;
    },
    [],
  );

  const quantities = useMemo(() => {
    const map = new Map<string, number>();
    for (const group of view.groups) {
      for (const line of group.lines) map.set(line.productId, line.quantity);
    }
    for (const line of view.unavailableLines) {
      map.set(line.productId, line.quantity);
    }
    return map;
  }, [view]);

  const api = useMemo<CartApi>(
    () => ({
      view,
      quantityOf: (productId) => quantities.get(productId) ?? 0,
      add: async (productId, quantity) => {
        const error = await run(() =>
          addCartItemAction({ productId, quantity }),
        );
        if (!error) setDrawer({ open: true, addedProductId: productId });
        return error;
      },
      setQuantity: (productId, quantity) =>
        run(() => updateCartItemAction({ productId, quantity })),
      remove: (productId) => run(() => removeCartItemAction({ productId })),
      replace: setView,
      drawer,
      closeDrawer: () => setDrawer((now) => ({ ...now, open: false })),
    }),
    [view, quantities, drawer, run],
  );

  return (
    <CartContext.Provider value={api}>
      {children}
      <CartDrawer />
    </CartContext.Provider>
  );
}
