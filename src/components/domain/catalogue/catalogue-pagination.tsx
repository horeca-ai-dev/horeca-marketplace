"use client";

/**
 * Under the grid (D7-A1): "Stranica 2 od 5" with the previous / next links. Not drawn for one page.
 * A page change replaces the history entry and scrolls back to the top of the results (`toResults`).
 * The words are the tables' ("Prethodna", "Sljedeća"), so paging reads the same everywhere.
 */
import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { changePage } from "@/lib/products/catalogue-url";
import { CatalogueLink, useCatalogueUrl } from "./catalogue-navigation";

function PageLink({
  href,
  label,
  icon,
  iconEnd = false,
}: {
  /** null = there is no such page: an inert button (the text next to it says which page this is). */
  href: string | null;
  label: string;
  icon: LucideIcon;
  iconEnd?: boolean;
}) {
  const content = (
    <>
      {iconEnd ? null : <Icon icon={icon} size={16} />}
      {label}
      {iconEnd ? <Icon icon={icon} size={16} /> : null}
    </>
  );
  if (href === null) {
    return (
      <Button disabled aria-disabled="true">
        {content}
      </Button>
    );
  }
  return (
    <Button asChild>
      <CatalogueLink href={href} toResults>
        {content}
      </CatalogueLink>
    </Button>
  );
}

export function CataloguePagination({
  page,
  pageCount,
}: {
  page: number;
  pageCount: number;
}) {
  const t = useTranslations();
  const { filters, hrefFor } = useCatalogueUrl();
  if (pageCount <= 1) return null;
  const to = (target: number) =>
    target >= 1 && target <= pageCount
      ? hrefFor(changePage(filters, target))
      : null;

  return (
    <nav
      aria-label={t("table.pagination")}
      className="mt-8 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-4 text-sm"
    >
      <p className="text-muted-foreground">
        {t("catalogue.list.page", { page, pageCount })}
      </p>
      <div className="flex gap-2">
        <PageLink
          href={to(page - 1)}
          label={t("table.previous")}
          icon={ChevronLeft}
        />
        <PageLink
          href={to(page + 1)}
          label={t("table.next")}
          icon={ChevronRight}
          iconEnd
        />
      </div>
    </nav>
  );
}
