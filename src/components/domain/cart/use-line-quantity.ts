"use client";

/**
 * The quantity of one cart line while the buyer changes it (D8-A1) — for the tile's stepper and the cart's
 * lines.
 *
 * A stepper is tapped several times in a row, so a change is shown at once (`draft`) and SENT 400 ms after
 * the last tap. One request per line at a time: a change made while a request is on its way is sent when that
 * one has answered, so the server always ends on the last quantity the buyer chose. When the server refuses
 * (the quantity rule, the product is gone), the stepper goes back to the stored quantity and `error` says why.
 * A change still waiting when the control disappears (the buyer moved to another page) is sent then.
 *
 * A REMOVAL that the server accepted is confirmed with a toast (D16-A2): the line and its controls are gone by
 * then, so nothing else on the page says what happened. The text does not name the product — a sentence around
 * a name would need its grammatical gender.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { CartErrorKey } from "@/lib/cart/errors";
import { notify } from "@/components/domain/toaster";
import { useCart } from "./cart-context";

const SEND_AFTER_MS = 400;

export function useLineQuantity(productId: string) {
  const t = useTranslations("cart.line");
  const { quantityOf, setQuantity, remove } = useCart();
  const stored = quantityOf(productId);
  const [draft, setDraft] = useState<number | null>(null);
  const [error, setError] = useState<CartErrorKey | null>(null);

  // The quantity the buyer wants and the server does not have yet (0 = remove); null = nothing to send.
  const wanted = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sending = useRef(false);
  // The newest write functions, for the send that happens after a later render or on unmount.
  const write = useRef({ setQuantity, remove });
  // The toast's text, for the same late send.
  const removedText = useRef(t("removed"));
  useEffect(() => {
    write.current = { setQuantity, remove };
    removedText.current = t("removed");
  });

  const send = useCallback(async () => {
    timer.current = null;
    if (sending.current || wanted.current === null) return;
    sending.current = true;
    let failure: CartErrorKey | null = null;
    let target: number;
    do {
      target = wanted.current;
      failure =
        target === 0
          ? await write.current.remove(productId)
          : await write.current.setQuantity(productId, target);
      // Changed again meanwhile: only the last quantity counts, so it is sent as well.
    } while (wanted.current !== target);
    sending.current = false;
    wanted.current = null;
    setDraft(null);
    setError(failure);
    if (target === 0 && !failure) notify.success(removedText.current);
  }, [productId]);

  const want = useCallback(
    (quantity: number, delay: number) => {
      setError(null);
      setDraft(quantity);
      wanted.current = quantity;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void send(), delay);
    },
    [send],
  );

  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        void send();
      }
    },
    [send],
  );

  return {
    /** What the stepper shows: the buyer's last choice, else the stored quantity (0 = not in the cart). */
    quantity: draft ?? stored,
    change: useCallback(
      (quantity: number) => want(quantity, SEND_AFTER_MS),
      [want],
    ),
    /** Takes the line out at once. */
    remove: useCallback(() => want(0, 0), [want]),
    error,
  };
}
