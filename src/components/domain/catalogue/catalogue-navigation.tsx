"use client";

/**
 * How the catalogue changes its URL (D7-A1). Every change of the query, sort, page or a filter:
 *
 * - REPLACES the history entry (`navigateTable`, as tables do): the URL holds the whole state, and one
 *   Back leaves the catalogue instead of replaying every filter. Opening a product is an ordinary link.
 * - runs in a transition, so `pending` is true until the new results are on screen. While it is, the
 *   grid shows skeleton tiles of the same size (CatalogueResults); the toolbar and the pagination stay
 *   mounted, so focus stays where it was. (`loading.tsx` is for arriving at the catalogue from another
 *   page.)
 * - a page change scrolls back to the top of the results once they are there.
 *
 * - may carry the state it is going to (`optimistic`): until the server answers, the controls already show
 *   it — a ticked checkbox is ticked at once, not when the results arrive. React drops it when the
 *   transition ends, so the URL is the truth again.
 *
 * ResultAnnouncer tells screen readers the new result count after each change.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useOptimistic,
  useRef,
  useTransition,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  TABLE_LINK,
  navigateTable,
} from "@/components/domain/data-table/table-url";
import { byId, focusIfLost } from "@/components/domain/focus-targets";
import {
  catalogueHref,
  clearSearch,
  readCatalogueQuery,
} from "@/lib/products/catalogue-url";
import type { SearchProductsFilters } from "@/lib/schemas/search";
import { RESULTS_ID } from "./layout";

type NavigateOptions = {
  /** Scroll to the top of the results when they arrive (a page change). */
  toResults?: boolean;
  /**
   * Move focus to the results' section when they arrive, if it was lost: for a control that the change itself
   * removes — the no-results „clear search" link (D20-A1).
   */
  focusResults?: boolean;
  /** The state the href leads to, shown by the controls while the navigation is on its way. */
  optimistic?: SearchProductsFilters;
};

type Navigation = {
  pending: boolean;
  /** Set only while a navigation that named its target state is pending. */
  optimistic: SearchProductsFilters | null;
  navigate: (href: string, options?: NavigateOptions) => void;
};

const NavigationContext = createContext<Navigation | null>(null);

export function CatalogueNavigation({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [optimistic, setOptimistic] =
    useOptimistic<SearchProductsFilters | null>(null);
  const scrollWhenDone = useRef(false);
  const focusWhenDone = useRef(false);

  const navigate = useCallback(
    (href: string, options?: NavigateOptions) => {
      scrollWhenDone.current = options?.toResults ?? false;
      focusWhenDone.current = options?.focusResults ?? false;
      startTransition(() => {
        setOptimistic(options?.optimistic ?? null);
        navigateTable(router, href);
      });
    },
    [router, setOptimistic],
  );

  useEffect(() => {
    if (pending) return;
    if (scrollWhenDone.current) {
      scrollWhenDone.current = false;
      document.getElementById(RESULTS_ID)?.scrollIntoView({ block: "start" });
    }
    if (focusWhenDone.current) {
      focusWhenDone.current = false;
      focusIfLost(() => byId(RESULTS_ID));
    }
  }, [pending]);

  const value = useMemo(
    () => ({ pending, optimistic, navigate }),
    [pending, optimistic, navigate],
  );
  return (
    <NavigationContext.Provider value={value}>
      {children}
    </NavigationContext.Provider>
  );
}

export function useCatalogueNavigation(): Navigation {
  const navigation = useContext(NavigationContext);
  if (!navigation) {
    throw new Error("Catalogue controls must be inside <CatalogueNavigation>.");
  }
  return navigation;
}

/**
 * The catalogue's state — the URL's, or the one a pending change is going to — with the link to any other
 * state (on whatever path the catalogue is) and `go`, which navigates there.
 */
export function useCatalogueUrl(): {
  filters: SearchProductsFilters;
  hrefFor: (filters: SearchProductsFilters) => string;
  go: (
    filters: SearchProductsFilters,
    options?: { toResults?: boolean; focusResults?: boolean },
  ) => void;
} {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const { optimistic, navigate } = useCatalogueNavigation();
  return useMemo(() => {
    const hrefFor = (filters: SearchProductsFilters) =>
      catalogueHref(pathname, query, filters);
    return {
      filters: optimistic ?? readCatalogueQuery(query),
      hrefFor,
      go: (filters, options) =>
        navigate(hrefFor(filters), { ...options, optimistic: filters }),
    };
  }, [pathname, query, optimistic, navigate]);
}

const isPlainClick = (event: MouseEvent) =>
  event.button === 0 &&
  !event.defaultPrevented &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey;

/**
 * A link to another catalogue state. A real <a href> (it can be copied or opened in a new tab); a plain
 * click goes through `navigate`, so the grid shows its loading state.
 */
export function CatalogueLink({
  href,
  toResults,
  ...props
}: Omit<ComponentProps<typeof Link>, "href" | "onClick" | "replace"> & {
  href: string;
  toResults?: boolean;
}) {
  const { navigate } = useCatalogueNavigation();
  return (
    <Link
      {...props}
      {...TABLE_LINK}
      href={href}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        navigate(href, { toResults });
      }}
    />
  );
}

/** A link to the catalogue in the state `to` — a filter added, removed or changed. */
export function FilterLink({
  to,
  ...props
}: Omit<ComponentProps<typeof CatalogueLink>, "href" | "onClick"> & {
  to: SearchProductsFilters;
}) {
  const { hrefFor, go } = useCatalogueUrl();
  const href = hrefFor(to);
  return (
    <Link
      {...props}
      {...TABLE_LINK}
      href={href}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        go(to);
      }}
    />
  );
}

/**
 * The no-results action: the catalogue without the query and without filters (the sort stays). The link goes
 * with the empty state it stands in, so focus moves to the results' section when they arrive.
 */
export function ClearSearchLink(
  props: Omit<ComponentProps<typeof FilterLink>, "to">,
) {
  const { filters, hrefFor, go } = useCatalogueUrl();
  const to = clearSearch(filters);
  return (
    <Link
      {...props}
      {...TABLE_LINK}
      href={hrefFor(to)}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        go(to, { focusResults: true });
      }}
    />
  );
}

/** The results, or — while a change is on its way — `skeleton` in their place. */
export function CatalogueResults({
  skeleton,
  children,
}: {
  skeleton: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations("common");
  const { pending } = useCatalogueNavigation();
  return (
    <div aria-busy={pending} data-slot="catalogue-results">
      {pending ? (
        <>
          <span className="sr-only">{t("loading")}</span>
          {skeleton}
        </>
      ) : (
        children
      )}
    </div>
  );
}

/**
 * A polite live region that reads `text` (the result count) after every change of the catalogue's URL —
 * also when the text itself did not change (another sort of the same results): the region is emptied
 * first, then filled, which is what makes a screen reader speak. Silent on the first render; the page
 * title and heading are read then.
 */
export function ResultAnnouncer({ text }: { text: string }) {
  const region = useRef<HTMLParagraphElement>(null);
  const query = useSearchParams().toString();
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const element = region.current;
    if (!element) return;
    element.textContent = "";
    const timer = window.setTimeout(() => {
      element.textContent = text;
    }, 100);
    return () => window.clearTimeout(timer);
  }, [query, text]);

  return (
    <p
      ref={region}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className="sr-only"
    />
  );
}
