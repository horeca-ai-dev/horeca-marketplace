/**
 * The geometry of the contract filter, shared by the toolbar and the loading skeletons of both contract pages, so the
 * table does not move when the page arrives. A plain module: a "use client" file could not hand these to loading.tsx.
 */
export const TOOLBAR_WIDTH = {
  status: "w-44",
} as const;
