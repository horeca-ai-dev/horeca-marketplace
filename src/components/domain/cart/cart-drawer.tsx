"use client";

/**
 * CartDrawer (D8-A1; DESIGN.md → Shopping mode → Cart drawer): after an add, the cart slides in from the
 * right (200 ms) — already grouped by supplier, each group with its sub-total — so the buyer sees what the
 * add did and goes on browsing. Full-screen below `md`.
 *
 * - It is a Sheet (Radix Dialog): the focus moves into it and stays there, Esc and the close button close
 *   it. Its description names the product just added, so a screen reader hears the result of the add.
 * - When it closes, the focus goes back to where the buyer was. The product page's add button is still
 *   there (Radix returns to it). The tile's "Dodajte" button is NOT — it has turned into the stepper — so
 *   the focus goes to that tile's quantity field (`data-cart-return`, set by TileAdd).
 * - Read-only: quantities are changed on the tile, the product page and the cart page.
 * - The one solid green button of shopping mode: "Pregledajte korpu". "Nastavite kupovinu" only closes.
 *
 * Rendered once, by CartProvider; opened only by `add` (never by a stepper change).
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { CART_HREF } from "@/lib/cart/href";
import { useCart } from "./cart-context";
import { CartLines, CartTotal } from "./cart-lines";

export function CartDrawer() {
  const t = useTranslations("cart");
  const { view, drawer, closeDrawer } = useCart();
  const added = view.groups
    .flatMap((group) => group.lines)
    .find((line) => line.productId === drawer.addedProductId);

  return (
    <Sheet
      open={drawer.open}
      onOpenChange={(open) => {
        if (!open) closeDrawer();
      }}
    >
      <SheetContent
        side="right"
        closeLabel={t("drawer.close")}
        className="w-full max-w-none md:max-w-md"
        onCloseAutoFocus={(event) => {
          const id = drawer.addedProductId;
          if (!id) return;
          const field = document.querySelector<HTMLElement>(
            `[data-cart-return="${CSS.escape(id)}"] input`,
          );
          if (!field) return;
          event.preventDefault();
          field.focus();
        }}
      >
        <SheetHeader className="border-b border-border py-3 pr-14">
          <SheetTitle>{t("title")}</SheetTitle>
          <SheetDescription>
            {added
              ? t("drawer.added", { name: added.name })
              : t("header.label", { count: view.lineCount })}
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-4">
          {view.lineCount === 0 ? (
            <p className="text-muted-foreground">{t("empty")}</p>
          ) : (
            <CartLines view={view} />
          )}
        </div>
        <div className="flex flex-col gap-3 border-t border-border px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {view.lineCount === 0 ? null : <CartTotal view={view} />}
          <Button asChild variant="primary">
            <Link href={CART_HREF} onClick={closeDrawer}>
              {t("drawer.review")}
            </Link>
          </Button>
          <SheetClose asChild>
            <Button type="button">{t("drawer.continue")}</Button>
          </SheetClose>
        </div>
      </SheetContent>
    </Sheet>
  );
}
