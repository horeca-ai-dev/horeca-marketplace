/**
 * Table state lives in the URL (DESIGN.md → How UI talks to the server): a sorted, paged list with an
 * open row is a shareable link, and the Server Component page reads the same parameters to query.
 *
 *   ?sort=<column key>&dir=asc|desc   ?page=<n> (1-based)   ?open=<row id>
 *
 * Pure functions over the current query string: every link keeps the parameters it does not own
 * (filters, search). Changing the sort or a filter goes back to page 1; opening or closing a row keeps
 * the page.
 *
 * History: sort, page and filter changes REPLACE the current history entry (`TABLE_LINK`,
 * `navigateTable`). The URL still holds the whole state — shareable, reload-safe — but Back leaves the
 * page instead of replaying every filter. The one exception is the side panel (use-panel-navigation.ts):
 * opening a row pushes one entry, so Back closes the panel.
 */
export const TABLE_PARAMS = {
  sort: "sort",
  dir: "dir",
  page: "page",
  open: "open",
} as const;

export type SortDir = "asc" | "desc";
export type SortState = { key: string; dir: SortDir } | null;

type Query = string | URLSearchParams;

/** Spread onto every <Link> that changes a table's sort, page or filters: no new history entry. */
export const TABLE_LINK = { replace: true, scroll: false } as const;

/** The part of Next's router a table needs (an interface, so a test can pass a fake). */
export type TableRouter = {
  replace: (href: string, options?: { scroll?: boolean }) => void;
};

/** The same from code (a select's onChange, a search form's submit): replace, never push. */
export function navigateTable(router: TableRouter, href: string): void {
  router.replace(href, { scroll: false });
}

function withParams(
  pathname: string,
  query: Query,
  change: (params: URLSearchParams) => void,
): string {
  const params = new URLSearchParams(query);
  change(params);
  const search = params.toString();
  return search ? `${pathname}?${search}` : pathname;
}

/** The sort the URL asks for, or null. The page must still check `key` against its own allow-list. */
export function readSort(query: Query): SortState {
  const params = new URLSearchParams(query);
  const key = params.get(TABLE_PARAMS.sort);
  if (!key) return null;
  return {
    key,
    dir: params.get(TABLE_PARAMS.dir) === "desc" ? "desc" : "asc",
  };
}

/** Click on a column header: first ascending, then descending, then ascending again. */
export function sortHref(pathname: string, query: Query, key: string): string {
  const current = readSort(query);
  const dir: SortDir =
    current?.key === key && current.dir === "asc" ? "desc" : "asc";
  return withParams(pathname, query, (p) => {
    p.set(TABLE_PARAMS.sort, key);
    p.set(TABLE_PARAMS.dir, dir);
    p.delete(TABLE_PARAMS.page);
    p.delete(TABLE_PARAMS.open);
  });
}

/** A page link; page 1 is the URL without `page`. */
export function pageHref(pathname: string, query: Query, page: number): string {
  return withParams(pathname, query, (p) => {
    if (page <= 1) p.delete(TABLE_PARAMS.page);
    else p.set(TABLE_PARAMS.page, String(page));
    p.delete(TABLE_PARAMS.open);
  });
}

export function openHref(
  pathname: string,
  query: Query,
  rowId: string,
): string {
  return withParams(pathname, query, (p) => p.set(TABLE_PARAMS.open, rowId));
}

export function closeHref(pathname: string, query: Query): string {
  return withParams(pathname, query, (p) => p.delete(TABLE_PARAMS.open));
}

/**
 * Change filters: a non-empty value sets the parameter, an empty one removes it. Back to page 1 (the
 * old page may not exist in the new result) and the panel closes; the sort stays.
 */
export function filterHref(
  pathname: string,
  query: Query,
  changes: Record<string, string>,
): string {
  return withParams(pathname, query, (p) => {
    for (const [key, value] of Object.entries(changes)) {
      if (value) p.set(key, value);
      else p.delete(key);
    }
    p.delete(TABLE_PARAMS.page);
    p.delete(TABLE_PARAMS.open);
  });
}

export type PageRange = {
  /** 1-based position of the first and last row shown; 0 / 0 when there are none. */
  from: number;
  to: number;
  total: number;
  pageCount: number;
};

/** "1–25 od 61" for the table's footer, from server-side paging. */
export function pageRange(
  page: number,
  pageSize: number,
  total: number,
): PageRange {
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return { from: 0, to: 0, total, pageCount };
  const from = Math.min((page - 1) * pageSize + 1, total);
  return { from, to: Math.min(page * pageSize, total), total, pageCount };
}
