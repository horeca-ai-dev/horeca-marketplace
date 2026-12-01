"use client";

/**
 * "Nastavite na porudžbinu" on the cart page (D9-A1): a link to the checkout that carries the purchase mode
 * chosen per supplier group. The choice lives in this page's `?direct=` (src/lib/cart/modes.ts) and is read in
 * the browser, so the link is client code; the checkout starts from the same parameter.
 *
 * The page's ONE solid green button (DESIGN.md principle 2).
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { DIRECT_PARAM } from "@/lib/cart/modes";
import { CHECKOUT_HREF, withDirectChoice } from "@/lib/checkout/href";

export function CheckoutLink({ children }: { children: ReactNode }) {
  const direct = useSearchParams().get(DIRECT_PARAM);
  return (
    <Button asChild variant="primary" className="mt-4 w-full">
      <Link href={withDirectChoice(CHECKOUT_HREF, direct)}>{children}</Link>
    </Button>
  );
}
