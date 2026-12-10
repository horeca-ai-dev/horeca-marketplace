/**
 * The geometry of the sub-order filters, shared by the toolbar and its loading skeleton (loading.tsx), so the table
 * does not move when the page arrives. A plain module: a "use client" file could not hand these to loading.tsx.
 */
export const TOOLBAR_WIDTH = {
  status: "w-44",
  mode: "w-44",
} as const;
