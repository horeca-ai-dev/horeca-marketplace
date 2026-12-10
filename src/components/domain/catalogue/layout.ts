/**
 * The geometry of the catalogue (D7-A1), shared by the real parts and their skeletons, so a skeleton has
 * the exact size of what it replaces and nothing moves when the results arrive (DESIGN.md → Skeletons).
 * A plain module: both Server and Client Components read it.
 */

/** 1 column below 360 px, then 2 / 3 / 4 (DESIGN.md → Shopping mode). */
export const GRID =
  "grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4";

/** The slot a tile's photo fills, for <img sizes>: 4 columns of the 1200 px container minus the rail. */
export const TILE_IMAGE_SIZES =
  "(min-width: 1280px) 220px, (min-width: 1024px) 22vw, (min-width: 768px) 33vw, (min-width: 360px) 50vw, 100vw";

/** From `lg`: the filter rail (240 px) to the left of the results; below it the rail is a bottom sheet. */
export const WITH_RAIL = "lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-8";
export const RAIL = "hidden lg:block";

export const TILE =
  "relative flex h-full min-w-0 flex-col rounded-md border border-border bg-background";
export const TILE_BODY = "flex flex-1 flex-col gap-2 p-3";
/** Two lines of 16 / 24 px text, always — a short name leaves the second line empty. */
export const TILE_NAME = "line-clamp-2 min-h-12 text-base";
/** One line of 14 / 20 px text. */
export const TILE_SUPPLIER = "truncate text-sm text-muted-foreground";
/** The badge's line (a badge is 24 px high). */
export const TILE_BADGE = "flex min-h-6 items-center";
/** The „Uporedite“ checkbox's line (stretch S2): one control high — 40 px, 44 px on touch. */
export const COMPARE_TOGGLE_ROW = "flex h-(--control-h) items-center gap-2";
/** Price (18 / 26 px) with the note (12 / 16 px) under it, pushed to the tile's bottom. */
export const TILE_PRICE = "mt-auto pt-1";

/** The sort and (below `lg`) the "Filteri" button; the search box is in the header (D7-A4). */
export const TOOLBAR = "mb-4 flex items-end gap-4 md:justify-end";
export const TOOLBAR_SORT = "min-w-0 flex-1 md:w-56 md:flex-none";

/** The line above the grid: the result count. */
export const SUMMARY =
  "mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground";

/** The element a page change scrolls back to. */
export const RESULTS_ID = "catalogue-results";

/** Tiles a skeleton draws when it cannot know how many will come (the first load). */
export const SKELETON_TILES = 8;
