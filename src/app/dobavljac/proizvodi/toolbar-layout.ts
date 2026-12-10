/**
 * The geometry of the product toolbar, shared by the toolbar and its loading skeleton (loading.tsx), so
 * the skeleton has the toolbar's exact size and the table does not move when the page arrives
 * (DESIGN.md → Skeletons: no layout shift). A plain module: a "use client" file could not hand these
 * values to the server-rendered loading state.
 */
export const TOOLBAR_WIDTH = {
  search: "w-64",
  /** The "Pretražite" button next to the search box (the skeleton's stand-in; the button sizes itself). */
  submit: "w-28",
  status: "w-44",
  category: "w-72",
} as const;
