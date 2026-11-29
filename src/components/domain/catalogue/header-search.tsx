"use client";

/**
 * The catalogue's search box in the buyer header (D7-A4; DESIGN.md → Header search). It writes the URL and
 * nothing else; where it goes is decided by `headerSearchTarget`:
 *
 * - on the catalogue: the same filters and sort with the new query, page 1, through the catalogue's
 *   transition (`go`): the history entry is replaced and the grid shows its skeleton until the results
 *   are there — exactly as the box above the grid did;
 * - on any other buyer page: `/buyer?q=…` as a NEW history entry (Back returns to that page); the catalogue's
 *   loading.tsx draws the skeleton.
 *
 * Label: visually hidden — a 56 px header has no room for a label above. The search icon and the visible
 * submit button ("Pretražite"; icon-only below `md`, its name stays for screen readers) say what it is.
 */
import { useId, useState, type FormEvent } from "react";
import { Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CATALOGUE_HREF } from "@/lib/products/catalogue-href";
import { headerSearchTarget } from "@/lib/products/catalogue-url";
import { cn } from "@/lib/utils";
import { useCatalogueUrl } from "./catalogue-navigation";

export function HeaderSearch({
  cataloguePath = CATALOGUE_HREF,
  className,
}: {
  /** The page that IS the catalogue (/dev/style for its sample). */
  cataloguePath?: string;
  className?: string;
}) {
  const t = useTranslations("catalogue.list.search");
  const router = useRouter();
  const pathname = usePathname();
  const { filters, go } = useCatalogueUrl();
  const id = useId();

  // On the catalogue the box shows the URL's query, re-keyed by it, so Back and "Poništite…" also reset
  // the text. On other pages it starts empty.
  const urlQ = pathname === cataloguePath ? (filters.q ?? "") : "";
  const [q, setQ] = useState(urlQ);
  const [qFromUrl, setQFromUrl] = useState(urlQ);
  if (qFromUrl !== urlQ) {
    setQFromUrl(urlQ);
    setQ(urlQ);
  }

  function search(event: FormEvent) {
    event.preventDefault();
    const target = headerSearchTarget({
      pathname,
      filters,
      text: q,
      cataloguePath,
    });
    if (target.onCatalogue) go(target.filters);
    else router.push(target.href);
  }

  return (
    <form
      role="search"
      onSubmit={search}
      className={cn("flex min-w-0 items-center gap-2", className)}
    >
      <Label htmlFor={id} className="sr-only">
        {t("label")}
      </Label>
      <div className="relative min-w-0 flex-1">
        <Icon
          icon={Search}
          size={16}
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={id}
          type="search"
          name="q"
          value={q}
          maxLength={100}
          autoComplete="off"
          enterKeyHint="search"
          className="pl-9"
          onChange={(event) => setQ(event.target.value)}
        />
      </div>
      <Button
        type="submit"
        variant="secondary"
        className="max-md:w-(--control-h) max-md:px-0"
      >
        <Icon icon={Search} size={16} className="md:hidden" />
        <span className="max-md:sr-only">{t("submit")}</span>
      </Button>
    </form>
  );
}
