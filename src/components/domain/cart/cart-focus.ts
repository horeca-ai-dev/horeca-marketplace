/**
 * Moves the keyboard focus when a line is removed on the cart page (D8-A1) — the DOM side of
 * src/lib/cart/focus.ts, which decides WHERE. Browser only; called from the remove buttons' click handlers.
 *
 * The page marks its parts with data attributes (cart-page-view.tsx): every group section
 * (`data-cart-group`, the "no longer on offer" section included) with its heading (`data-cart-heading`,
 * focusable by script), every line (`data-cart-line`), every remove button (`data-cart-remove`). A line whose
 * removal is on its way has no remove button any more.
 *
 * The focus moves AT THE CLICK, before the button disappears: the neighbouring line (or the group heading)
 * is already on the page and stays there when the page is rendered again. Only the empty state does not
 * exist yet: the wish is remembered for a few seconds and EmptyCartAction takes the focus when it appears.
 * If the server then refuses the removal, the line's controls and the reason come back (`role="alert"`),
 * and the focus stays where it was moved to.
 */
import { focusAfterRemove } from "@/lib/cart/focus";

const GROUP = "[data-cart-group]";
const LINE = "[data-cart-line]";
const REMOVE = "[data-cart-remove]";
const HEADING = "[data-cart-heading]";

/** How long the wish "focus the empty state" stays valid — the page is rendered again well within it. */
const EMPTY_FOCUS_MS = 10_000;
let emptyFocusUntil = 0;

export function moveFocusAfterRemove(button: HTMLElement): void {
  const ownLine = button.closest(LINE);
  const ownGroup = button.closest(GROUP);
  if (!ownLine || !ownGroup) return;

  const groups = [...document.querySelectorAll<HTMLElement>(GROUP)];
  const lines = groups.map((group) => [
    ...group.querySelectorAll<HTMLElement>(LINE),
  ]);
  const g = groups.indexOf(ownGroup as HTMLElement);
  const l = lines[g]?.indexOf(ownLine as HTMLElement) ?? -1;
  if (g < 0 || l < 0) return;

  const target = focusAfterRemove(
    lines.map((group) =>
      group.map((line) => line.querySelector(REMOVE) !== null),
    ),
    g,
    l,
  );
  switch (target.kind) {
    case "line":
      lines[target.group]![target.line]!.querySelector<HTMLElement>(
        REMOVE,
      )?.focus();
      return;
    case "group":
      groups[target.group]!.querySelector<HTMLElement>(HEADING)?.focus();
      return;
    case "empty":
      emptyFocusUntil = Date.now() + EMPTY_FOCUS_MS;
  }
}

/** Whether the empty state should take the focus now (asked once: the wish is used up). */
export function takeEmptyCartFocus(): boolean {
  const wanted = Date.now() < emptyFocusUntil;
  emptyFocusUntil = 0;
  return wanted;
}
