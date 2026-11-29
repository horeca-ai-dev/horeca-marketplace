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
 * ResultAnnouncer tells screen readers the new result count after each change.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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
};

type Navigation = {
  pending: boolean;
  navigate: (href: string, options?: NavigateOptions) => void;
};

const NavigationContext = createContext<Navigation | null>(null);

export function CatalogueNavigation({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const scrollWhenDone = useRef(false);

  const navigate = useCallback(
    (href: string, options?: NavigateOptions) => {
      scrollWhenDone.current = options?.toResults ?? false;
      startTransition(() => navigateTable(router, href));
    },
    [router],
  );

  useEffect(() => {
    if (pending || !scrollWhenDone.current) return;
    scrollWhenDone.current = false;
    document.getElementById(RESULTS_ID)?.scrollIntoView({ block: "start" });
  }, [pending]);

  const value = useMemo(() => ({ pending, navigate }), [pending, navigate]);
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

/** The state the URL holds now, and the link to any other state (on whatever path the catalogue is). */
export function useCatalogueUrl(): {
  filters: SearchProductsFilters;
  hrefFor: (filters: SearchProductsFilters) => string;
} {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  return useMemo(
    () => ({
      filters: readCatalogueQuery(query),
      hrefFor: (filters) => catalogueHref(pathname, query, filters),
    }),
    [pathname, query],
  );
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

/** The no-results action: the catalogue without the query and without filters (the sort stays). */
export function ClearSearchLink(
  props: Omit<ComponentProps<typeof CatalogueLink>, "href">,
) {
  const { filters, hrefFor } = useCatalogueUrl();
  return <CatalogueLink {...props} href={hrefFor(clearSearch(filters))} />;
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
