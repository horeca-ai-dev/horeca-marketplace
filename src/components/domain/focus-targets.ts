/**
 * Elements that are still on the page after a refresh, for `focusAfterClose` (src/components/ui/dialog.tsx):
 * a dialog whose success removes the button that opened it returns focus to one of these instead of
 * letting it fall to <body> (D20-A1).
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
