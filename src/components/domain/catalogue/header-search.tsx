"use client";

/**
 * The catalogue's search box in the buyer header (D7-A4; DESIGN.md → Header search). It writes the URL and
 * nothing else; where it goes is decided by `headerSearchTarget`:
 *
 * - on the catalogue: the same filters and sort with the new query, page 1, through the catalogue's
 *   transition (`go`): the history entry is replaced and the grid shows its skeleton until the results
 *   are there — exactly as the box above the grid did;
 * - on any other buyer page: `/kupac?q=…` as a NEW history entry (Back returns to that page); the catalogue's
 *   loading.tsx draws the skeleton.
 *
 * AI interpretation (stretch S4, D18-A1; DESIGN.md → Interpreted search): with `aiSearch` on, a sentence
 * (`qualifiesForInterpretation`) is first sent to `interpretSearchAction` — it only stores the request and queues
 * the job — and the navigation then carries its id (`nl`); the catalogue page shows the plain search and polls.
 * Whatever goes wrong there (AI off, a limit, no answer in 2 s) the search goes on as a plain one, with no message.
 * Any new search drops the previous interpretation's parameters.
 *
 * Label: visually hidden — the box is a header row of its own (app-shell.tsx), one control high. The search icon and the visible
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
import {
  qualifiesForInterpretation,
  withInterpretation,
} from "@/lib/products/catalogue-interpretation";
import { headerSearchTarget } from "@/lib/products/catalogue-url";
import { cn } from "@/lib/utils";
import { interpretSearchAction } from "@/server/actions/ai-search";
import {
  useCatalogueNavigation,
  useCatalogueUrl,
} from "./catalogue-navigation";

/** The action is one insert and one queued job; past this the search does not wait for it. */
const ASK_TIMEOUT_MS = 2000;

/** The id of a new interpretation request, or null: every failure means "search plainly" (ai-search.ts). */
async function askForInterpretation(query: string): Promise<string | null> {
  let timer: number | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = window.setTimeout(() => resolve(null), ASK_TIMEOUT_MS);
  });
  try {
    const result = await Promise.race([
      interpretSearchAction({ query }),
      timeout,
    ]);
    return result?.data?.requestId ?? null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export function HeaderSearch({
  cataloguePath = CATALOGUE_HREF,
  aiSearch = false,
  className,
}: {
  /** `env.AI_ENABLED`, from the layout's Server Component. Off: the action is never called. */
  aiSearch?: boolean;
  /** The page that IS the catalogue (/dev/style for its sample). */
  cataloguePath?: string;
  className?: string;
}) {
  const t = useTranslations("catalogue.list.search");
  const router = useRouter();
  const pathname = usePathname();
  const { filters, hrefFor } = useCatalogueUrl();
  const { navigate } = useCatalogueNavigation();
  const id = useId();
  const [asking, setAsking] = useState(false);

  // On the catalogue the box shows the URL's query, re-keyed by it, so Back and "Poništite…" also reset
  // the text. On other pages it starts empty.
  const urlQ = pathname === cataloguePath ? (filters.q ?? "") : "";
  const [q, setQ] = useState(urlQ);
  const [qFromUrl, setQFromUrl] = useState(urlQ);
  if (qFromUrl !== urlQ) {
    setQFromUrl(urlQ);
    setQ(urlQ);
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    if (asking) return;
    const target = headerSearchTarget({
      pathname,
      filters,
      text: q,
      cataloguePath,
    });
    let requestId: string | null = null;
    if (aiSearch && qualifiesForInterpretation(q, urlQ)) {
      setAsking(true);
      requestId = await askForInterpretation(q.trim());
      setAsking(false);
    }
    const marker = requestId === null ? null : { requestId };
    if (target.onCatalogue) {
      navigate(withInterpretation(hrefFor(target.filters), marker), {
        optimistic: target.filters,
      });
    } else {
      router.push(withInterpretation(target.href, marker));
    }
  }

  return (
    <form
      role="search"
      onSubmit={(event) => void search(event)}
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
