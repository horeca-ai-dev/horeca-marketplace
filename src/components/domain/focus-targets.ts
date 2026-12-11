/**
 * Elements that are still on the page after a refresh, for `focusAfterClose` (src/components/ui/dialog.tsx):
 * a dialog whose success removes the button that opened it returns focus to one of these instead of
 * letting it fall to <body> (D20-A1) — and `focusIfLost`, the same for a button outside a dialog.
 */

/** The page's H1 (PageHeader gives it tabIndex -1). */
export const pageHeading = () => document.querySelector<HTMLElement>("main h1");

/** The title link of a DataTable row. It exists twice (table / stacked rows): the one on screen. */
export const rowLink = (rowId: string) =>
  [
    ...document.querySelectorAll<HTMLElement>(
      `[data-row-link="${CSS.escape(rowId)}"]`,
    ),
  ].find((element) => element.getClientRects().length > 0);

/** An element by id (a section heading with tabIndex -1). */
export const byId = (id: string) => document.getElementById(id);

/** A sub-order's card heading (buyer, admin) or, in the supplier's panel, the panel's title. */
export const subOrderHeading = (subOrderId: string) =>
  byId(`sub-order-${subOrderId}`) ??
  document.querySelector<HTMLElement>('[data-slot="sheet-title"]');

/**
 * For an action OUTSIDE a dialog that removes (or disables) the button it was started from: call it when the
 * page is there again — after the transition, not in the click handler, because the button only goes when the
 * new page arrives. Focus moves to `target()` only if it was lost (it fell to <body>); a user who has moved
 * on in the meantime is left alone. Name the button itself first when it can survive: a browser also drops
 * the focus of a button that was disabled while it waited.
 */
export function focusIfLost(target: () => HTMLElement | null | undefined) {
  const active = document.activeElement;
  if (active && active !== document.body && active.isConnected) return;
  target()?.focus();
}
