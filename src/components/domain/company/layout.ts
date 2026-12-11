/**
 * Layout classes the company pages share with their loading skeleton (company-skeleton.tsx), so the two cannot
 * drift apart. A plain module: the sections are Client Components, and a Server Component cannot read a string
 * exported from a "use client" file.
 */

/** The two-column list of a section: label left, value right. */
export const DETAIL_LIST = "max-w-3xl";

/** One row of it: 1 px line under it; label above the value below `md`. */
export const DETAIL_ROW =
  "grid gap-1 border-b border-border py-2 md:grid-cols-[14rem_1fr] md:gap-4";

/** A section's first line: its H2 and, on the right, its buttons. */
export const SECTION_HEADING_ROW =
  "flex flex-wrap items-center justify-between gap-4";
