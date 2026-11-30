"use client";

/**
 * The empty cart's one action, "Otvorite katalog" (D8-A1). A plain link — client code only because it takes
 * the keyboard focus when the buyer has just removed the cart's LAST line (cart-focus.ts): the controls that
 * had the focus are gone, and this is the next step.
 */
import { useEffect, useRef } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { takeEmptyCartFocus } from "./cart-focus";

export function EmptyCartAction({
  href,
  children,
}: {
  href: string;
  children: string;
}) {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (takeEmptyCartFocus()) link.current?.focus();
  }, []);
  return (
    <Button asChild>
      <Link ref={link} href={href}>
        {children}
      </Link>
    </Button>
  );
}
