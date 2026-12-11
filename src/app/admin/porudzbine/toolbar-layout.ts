/**
 * The geometry of the admin's order filters, shared by the toolbar and its loading skeleton (loading.tsx), so the
 * table does not move when the page arrives. A plain module: a "use client" file could not hand these to loading.tsx.
 */
export const TOOLBAR_WIDTH = {
  status: "w-full md:w-44",
  paymentStatus: "w-full md:w-44",
} as const;

/**
 * Below `md` a filter is fluid: it grows from 176 px, so the two share a row where both fit and take a row each on
 * a 360 px phone (D20-A1, F26). From `md` it is as wide as its control again.
 */
export const TOOLBAR_FIELD = "grow basis-44 md:grow-0 md:basis-auto";
