"use client";

/**
 * The active filters as removable chips above the grid, with "Poništite sve" (D7-A1; DESIGN.md →
 * Shopping mode → Filters). Which chips there are, and what remains when one is removed, is decided by
 * `activeFilterChips` (pure, tested); this component only words and draws them.
 *
 * A chip is a link that removes its filter: white with the control border and an ✕ — not a badge (a
 * badge is a tint with a dot and is never clickable) and not a button's solid fill. Its accessible name
 * says what it does: "Uklonite filter: Dobavljač: Vetro Pro d.o.o.".
 *
 * Two groups (stretch S4, D18-A1): the filters an AI interpretation of the search set — while they still have
 * its value (`splitInterpretedChips`) — under the visible heading "Protumačeno iz Vaše pretrage", with
 * "Pretražite bez tumačenja" (the sentence as a plain search); then the filters set by hand. The same chip in
 * both: an interpreted filter is an ordinary filter, only named as read from the search. "Poništite sve" clears
 * both groups.
 *
 * Names come from the facets. `filters.unknown` is the ONE fallback, for a name the facets do not have:
 * the chip is still there and still removable.
 */
import { X } from "lucide-react";
import { useId } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/icon";
import { formatMoney, formatNumber } from "@/lib/format";
import {
  activeFilterChips,
  type FilterChip,
} from "@/lib/products/catalogue-chips";
import {
  splitInterpretedChips,
  withInterpretation,
  withoutInterpretation,
  type CatalogueInterpretation,
} from "@/lib/products/catalogue-interpretation";
import { clearFilters } from "@/lib/products/catalogue-url";
import type { SearchFacets } from "@/lib/schemas/search";
import {
  CatalogueLink,
  FilterLink,
  useCatalogueUrl,
} from "./catalogue-navigation";

const CHIP =
  "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border border-input bg-background px-2 text-sm text-foreground transition-colors hover:bg-surface pointer-coarse:min-h-11";
const TEXT_LINK =
  "inline-flex min-h-8 items-center rounded-md px-2 text-sm font-semibold text-primary hover:bg-surface pointer-coarse:min-h-11";

export function ActiveFilterChips({
  facets,
  categoryName,
  interpretation = null,
}: {
  /** The applied AI interpretation of the search; null without one. */
  interpretation?: Extract<CatalogueInterpretation, { status: "ready" }> | null;
  facets: SearchFacets;
  /** The chosen category's name; null when none is chosen or it is not known. */
  categoryName: string | null;
}) {
  const t = useTranslations("catalogue.filters");
  const tInterpretation = useTranslations("catalogue.interpretation");
  const { filters, hrefFor } = useCatalogueUrl();
  const headingId = useId();
  const chips = activeFilterChips(filters, facets, categoryName);
  if (chips.length === 0) return null;
  const groups = splitInterpretedChips(
    chips,
    filters,
    interpretation?.filters ?? null,
  );

  const unknown = t("unknown");
  const money = (cents: number) => formatMoney(BigInt(cents));
  const amount = (value: number, unit: string | null) =>
    unit ? `${formatNumber(value, 6)} ${unit}` : formatNumber(value, 6);
  /** "from – to", "from" or "to", whichever ends the range has. */
  const span = <V,>(
    keys: { both: V; min: V; max: V },
    min: string | undefined,
    max: string | undefined,
  ): [V, { min: string; max: string }] => [
    min !== undefined && max !== undefined
      ? keys.both
      : min !== undefined
        ? keys.min
        : keys.max,
    { min: min ?? "", max: max ?? "" },
  ];

  function text(chip: FilterChip): string {
    switch (chip.kind) {
      case "category":
        return t("chips.category", { name: chip.name ?? unknown });
      case "supplier":
        return t("chips.supplier", { name: chip.name ?? unknown });
      case "price": {
        const [key, values] = span(
          {
            both: "chips.priceBoth",
            min: "chips.priceMin",
            max: "chips.priceMax",
          } as const,
          chip.minCents === undefined ? undefined : money(chip.minCents),
          chip.maxCents === undefined ? undefined : money(chip.maxCents),
        );
        return t(key, values);
      }
      case "enum":
        return t("chips.value", {
          label: chip.label ?? unknown,
          value: chip.value ?? unknown,
        });
      case "boolean":
        return t("chips.value", {
          label: chip.label ?? unknown,
          value: chip.value ? t("boolean.yes") : t("boolean.no"),
        });
      case "range": {
        const [key, values] = span(
          {
            both: "chips.rangeBoth",
            min: "chips.rangeMin",
            max: "chips.rangeMax",
          } as const,
          chip.min === undefined ? undefined : amount(chip.min, chip.unit),
          chip.max === undefined ? undefined : amount(chip.max, chip.unit),
        );
        return t(key, { label: chip.label ?? unknown, ...values });
      }
    }
  }

  const list = (items: FilterChip[]) =>
    items.map((chip) => {
      const label = text(chip);
      return (
        <li key={chip.id} className="max-w-full">
          <FilterLink
            to={chip.without}
            aria-label={t("chips.remove", { filter: label })}
            className={CHIP}
          >
            <span className="truncate">{label}</span>
            <Icon icon={X} size={16} />
          </FilterLink>
        </li>
      );
    });

  return (
    <div className="mb-4 flex flex-col gap-2">
      {interpretation && groups.interpreted.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <h2
            id={headingId}
            className="w-full text-sm font-semibold text-foreground"
          >
            {tInterpretation("heading")}
          </h2>
          <ul aria-labelledby={headingId} className="contents">
            {list(groups.interpreted)}
          </ul>
          {/* Not a FilterLink: this one also drops the interpretation's own URL parameters. */}
          <CatalogueLink
            href={withInterpretation(
              hrefFor(
                withoutInterpretation(
                  filters,
                  interpretation.filters,
                  interpretation.sentence,
                ),
              ),
              null,
            )}
            className={TEXT_LINK}
          >
            {tInterpretation("plain")}
          </CatalogueLink>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {groups.other.length > 0 ? (
          <ul aria-label={t("chips.label")} className="contents">
            {list(groups.other)}
          </ul>
        ) : null}
        <FilterLink to={clearFilters(filters)} className={TEXT_LINK}>
          {t("chips.clear")}
        </FilterLink>
      </div>
    </div>
  );
}
