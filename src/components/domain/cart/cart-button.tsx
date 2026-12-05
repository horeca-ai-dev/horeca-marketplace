"use client";

/**
 * The cart in the buyer header (DESIGN.md → Layout → Header: "cart with count"): a link to the cart page
 * with the number of LINES (not the sum of quantities — `CartView.lineCount`).
 *
 * The count is plain text next to the icon, not a filled bubble: solid fills are for buttons only
 * (principle 3). The accessible name says the whole thing ("Korpa: 3 stavke"); the visible number is the
 * same fact, so it is hidden from screen readers. The name changes with the cart, and a polite live region
 * announces it — so adding from a tile is heard even when the drawer is not opened.
 */
import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { CART_HREF } from "@/lib/cart/href";
import { cn } from "@/lib/utils";
import { useCart } from "./cart-context";

export function CartButton() {
  const t = useTranslations("cart");
  const { view } = useCart();
  const label = t("header.label", { count: view.lineCount });
  return (
    <>
      <Link
        href={CART_HREF}
        aria-label={label}
        data-slot="cart-button"
        className={cn(
          buttonVariants({ variant: "ghost" }),
          // At least as wide as it is high: an empty cart shows only the icon.
          "min-w-(--control-h) gap-1 px-2 text-foreground",
        )}
      >
        <Icon icon={ShoppingCart} />
        {view.lineCount > 0 ? (
          <span aria-hidden="true">{view.lineCount}</span>
        ) : null}
      </Link>
      <span role="status" className="sr-only">
        {label}
      </span>
    </>
  );
}
