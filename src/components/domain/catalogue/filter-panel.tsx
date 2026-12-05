"use client";

/**
 * The catalogue's filters (D7-A1; DESIGN.md → Shopping mode → Filters, Components → FilterRail /
 * FilterSheet). ONE panel, drawn twice by the view: as the left rail from `lg`, and inside the bottom
 * sheet below it.
 *
 *   Kategorija   the path to the chosen category and its sub-categories, with counts
 *   Cijena       from / to in €, net (the base price), applied with a button
 *   Dobavljač    checkboxes with counts
 *   attributes   the filterable attributes of the chosen category, by type:
 *                enum → checkboxes · boolean → Svejedno / Da / Ne · number → from / to
 *
 * Everything shown comes from the result's FACETS: values, names and counts. A count is what choosing
 * the value would give with the other filters as they are; a selected value is always in its facet
 * (count 0 if nothing matches). The panel writes the URL and nothing else — the page searches again.
 * Checkboxes, radios and links apply at once; a range applies with its (secondary) button, because a
 * half-typed number is not a filter.
 *
 * Without results the facets are empty or without bounds (`priceRange` null, a number facet's `min` /
 * `max` null): the fields stay and only their hint goes.
 */
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { formatMoney, formatNumber } from "@/lib/format";
import { decimalInputText, moneyInputText } from "@/lib/number-input";
import {
  parseAttributeNumberInput,
  parsePriceInput,
  readRangeInput,
} from "@/lib/products/catalogue-range";
import { changeFilters, type FilterChange } from "@/lib/products/catalogue-url";
import type { CategoryStep } from "@/lib/products/category-path";
import {
  FILTER_VALUES_MAX,
  type AttributeFacet,
  type AttributeFilter,
  type SearchFacets,
} from "@/lib/schemas/search";
import { FilterLink, useCatalogueUrl } from "./catalogue-navigation";
import { cn } from "@/lib/utils";

/** Options of a check list shown before "Prikažite sve". */
const COLLAPSED_OPTIONS = 8;

const GROUP = "border-t border-border py-4 first:border-t-0 first:pt-0";
const GROUP_TITLE = "mb-2 text-sm font-semibold text-foreground";
/** A row of a list: at least 32 px high (44 px on touch), the count at the end. */
const ROW = "flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11";
const COUNT = "ml-auto pl-2 text-muted-foreground";
/** A row's label or link fills the row (height and free width): the whole line is the 44-px touch target. */
const ROW_TARGET = "flex min-w-0 flex-1 items-center self-stretch";

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className={GROUP}>
      <h3 id={id} className={GROUP_TITLE}>
        {title}
      </h3>
      {children}
    </div>
  );
}

// ───────────────────────── category ─────────────────────────

function CategoryGroup({
  path,
  subCategories,
}: {
  path: CategoryStep[];
  /** The direct sub-categories of the chosen category (the roots when none is chosen). */
  subCategories: SearchFacets["categories"];
}) {
  const t = useTranslations("catalogue.filters.category");
  const { filters } = useCatalogueUrl();
  const link = cn(
    ROW_TARGET,
    "rounded-md underline-offset-4 hover:underline [overflow-wrap:anywhere]",
  );
  const to = (categoryId: string | undefined) =>
    changeFilters(filters, { categoryId });

  if (path.length === 0 && subCategories.length === 0) return null;
  return (
    <nav aria-label={t("title")} className={GROUP}>
      <h3 className={GROUP_TITLE}>{t("title")}</h3>
      <ul>
        {path.length > 0 ? (
          <li className={ROW}>
            <FilterLink to={to(undefined)} className={link}>
              {t("all")}
            </FilterLink>
          </li>
        ) : null}
        {path.map((step, index) => {
          const current = index === path.length - 1;
          return (
            <li
              key={step.id}
              className={ROW}
              // One step in per level; the levels are few (the tree is 3 deep).
              style={{ paddingInlineStart: `${(index + 1) * 0.75}rem` }}
            >
              {current ? (
                <span aria-current="true" className="min-w-0 font-semibold">
                  {step.name}
                </span>
              ) : (
                <FilterLink to={to(step.id)} className={link}>
                  {step.name}
                </FilterLink>
              )}
            </li>
          );
        })}
        {subCategories.map((category) => (
          <li
            key={category.id}
            className={ROW}
            style={{ paddingInlineStart: `${(path.length + 1) * 0.75}rem` }}
          >
            <FilterLink to={to(category.id)} className={link}>
              {category.name}
            </FilterLink>
            <span className={COUNT}>{formatNumber(category.count)}</span>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// ───────────────────────── check list ─────────────────────────

type Option = { value: string; label: string; count: number };

function CheckList({
  title,
  options,
  selected,
  onChange,
}: {
  title: string;
  options: Option[];
  selected: readonly string[];
  onChange: (values: string[]) => void;
}) {
  const t = useTranslations("catalogue.filters.list");
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  if (options.length === 0) return null;

  // Collapsed: the first few, and every selected one wherever it is in the list.
  const visible = expanded
    ? options
    : options.filter(
        (option, index) =>
          index < COLLAPSED_OPTIONS || selected.includes(option.value),
      );
  const full = selected.length >= FILTER_VALUES_MAX;
  const toggle = (value: string, checked: boolean) =>
    onChange(
      checked
        ? [...selected, value]
        : selected.filter((other) => other !== value),
    );

  return (
    <Group title={title}>
      <ul>
        {visible.map((option, index) => {
          const checked = selected.includes(option.value);
          const optionId = `${id}-${index}`;
          return (
            <li key={option.value} className={ROW}>
              <Checkbox
                id={optionId}
                checked={checked}
                disabled={full && !checked}
                aria-describedby={full ? `${id}-limit` : undefined}
                onCheckedChange={(next) => toggle(option.value, next === true)}
              />
              <label
                htmlFor={optionId}
                className={cn(ROW_TARGET, "[overflow-wrap:anywhere]")}
              >
                {option.label}
              </label>
              <span className={COUNT}>{formatNumber(option.count)}</span>
            </li>
          );
        })}
      </ul>
      {full ? (
        <p id={`${id}-limit`} className="mt-1 text-xs text-muted-foreground">
          {t("limit", { max: FILTER_VALUES_MAX })}
        </p>
      ) : null}
      {options.length > visible.length || expanded ? (
        <Button
          type="button"
          variant="ghost"
          className="mt-1 -ml-2 px-2"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? t("less") : t("more", { count: options.length })}
        </Button>
      ) : null}
    </Group>
  );
}

// ───────────────────────── range ─────────────────────────

/**
 * Two text fields and "Primijenite". `min` / `max` are the applied values as field text; the fields are
 * re-keyed by them, so removing the chip (or Back) also empties the fields.
 */
function RangeGroup({
  title,
  minLabel,
  maxLabel,
  min,
  max,
  hint,
  invalidMessage,
  parse,
  onApply,
}: {
  title: string;
  minLabel: string;
  maxLabel: string;
  min: string;
  max: string;
  /** The range the other filters allow; null when there are no results to take it from. */
  hint: string | null;
  invalidMessage: string;
  parse: (text: string) => number | null;
  onApply: (min: number | undefined, max: number | undefined) => void;
}) {
  const t = useTranslations("catalogue.filters.range");
  const id = useId();
  const applied = `${min}|${max}`;
  const [state, setState] = useState({ applied, min, max });
  const [error, setError] = useState<"min" | "max" | "order" | null>(null);
  if (state.applied !== applied) {
    setState({ applied, min, max });
    setError(null);
  }

  function apply(event: FormEvent) {
    event.preventDefault();
    const range = readRangeInput(state.min, state.max, parse);
    if (!range.ok) return setError(range.error);
    setError(null);
    onApply(range.min, range.max);
  }

  const describedBy =
    [error ? `${id}-error` : null, hint ? `${id}-hint` : null]
      .filter(Boolean)
      .join(" ") || undefined;
  const field = (which: "min" | "max", label: string) => (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <Label htmlFor={`${id}-${which}`}>{label}</Label>
      <Input
        id={`${id}-${which}`}
        inputMode="decimal"
        autoComplete="off"
        value={state[which]}
        aria-invalid={error === which || error === "order" || undefined}
        aria-describedby={describedBy}
        onChange={(event) =>
          setState({ ...state, [which]: event.target.value })
        }
      />
    </div>
  );

  return (
    <Group title={title}>
      <form onSubmit={apply} noValidate>
        <div className="flex items-end gap-2">
          {field("min", minLabel)}
          {field("max", maxLabel)}
        </div>
        {error ? (
          <p
            id={`${id}-error`}
            role="alert"
            className="mt-1 text-sm text-negative-text"
          >
            {error === "order" ? t("order") : invalidMessage}
          </p>
        ) : null}
        {hint ? (
          <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
            {hint}
          </p>
        ) : null}
        <Button type="submit" variant="secondary" className="mt-2 w-full">
          {t("apply")}
        </Button>
      </form>
    </Group>
  );
}

// ───────────────────────── attributes ─────────────────────────

const ANY = "any";

function BooleanGroup({
  facet,
  value,
  onChange,
}: {
  facet: Extract<AttributeFacet, { type: "boolean" }>;
  value: boolean | undefined;
  onChange: (value: boolean | undefined) => void;
}) {
  const t = useTranslations("catalogue.filters.boolean");
  const id = useId();
  const options = [
    { value: ANY, label: t("any"), count: null },
    { value: "true", label: t("yes"), count: facet.trueCount },
    { value: "false", label: t("no"), count: facet.falseCount },
  ];
  return (
    <Group title={facet.label}>
      <RadioGroup
        aria-label={facet.label}
        className="gap-0"
        value={value === undefined ? ANY : String(value)}
        onValueChange={(next) =>
          onChange(next === ANY ? undefined : next === "true")
        }
      >
        {options.map((option) => (
          <div key={option.value} className={ROW}>
            <RadioGroupItem id={`${id}-${option.value}`} value={option.value} />
            <label htmlFor={`${id}-${option.value}`} className={ROW_TARGET}>
              {option.label}
            </label>
            {option.count === null ? null : (
              <span className={COUNT}>{formatNumber(option.count)}</span>
            )}
          </div>
        ))}
      </RadioGroup>
    </Group>
  );
}

function AttributeGroup({
  facet,
  filter,
  onChange,
}: {
  facet: AttributeFacet;
  filter: AttributeFilter | undefined;
  onChange: (filter: AttributeFilter | undefined) => void;
}) {
  const t = useTranslations("catalogue.filters.range");

  if (facet.type === "enum") {
    return (
      <CheckList
        title={facet.label}
        options={facet.values}
        selected={Array.isArray(filter) ? filter : []}
        onChange={(values) => onChange(values.length > 0 ? values : undefined)}
      />
    );
  }
  if (facet.type === "boolean") {
    return (
      <BooleanGroup
        facet={facet}
        value={typeof filter === "boolean" ? filter : undefined}
        onChange={onChange}
      />
    );
  }

  const range =
    typeof filter === "object" && !Array.isArray(filter) ? filter : {};
  const text = (value: number | undefined) =>
    value === undefined ? "" : decimalInputText(value);
  return (
    <RangeGroup
      title={facet.label}
      minLabel={facet.unit ? t("minUnit", { unit: facet.unit }) : t("min")}
      maxLabel={facet.unit ? t("maxUnit", { unit: facet.unit }) : t("max")}
      min={text(range.min)}
      max={text(range.max)}
      // No result has a value for this attribute: the fields stay, there is just no range to name.
      hint={
        facet.min === null || facet.max === null
          ? null
          : t("hint", {
              min: formatNumber(facet.min, 6),
              max: formatNumber(facet.max, 6),
            })
      }
      invalidMessage={t("invalid")}
      parse={parseAttributeNumberInput}
      onApply={(min, max) =>
        onChange(
          min === undefined && max === undefined
            ? undefined
            : {
                ...(min !== undefined && { min }),
                ...(max !== undefined && { max }),
              },
        )
      }
    />
  );
}

// ───────────────────────── panel ─────────────────────────

export function FilterPanel({
  facets,
  categoryPath,
}: {
  facets: SearchFacets;
  /** From the root down to the chosen category; empty when none is chosen (or it is not known). */
  categoryPath: CategoryStep[];
}) {
  const t = useTranslations("catalogue.filters");
  const { filters, go } = useCatalogueUrl();
  const change = (next: FilterChange) => go(changeFilters(filters, next));
  const attributes = filters.attributes ?? {};
  const changeAttribute = (
    key: string,
    filter: AttributeFilter | undefined,
  ) => {
    const rest = Object.fromEntries(
      Object.entries(attributes).filter(([other]) => other !== key),
    );
    const next = filter === undefined ? rest : { ...rest, [key]: filter };
    change({ attributes: Object.keys(next).length > 0 ? next : undefined });
  };
  const priceText = (cents: number | undefined) =>
    cents === undefined ? "" : moneyInputText(cents);

  return (
    <div data-slot="filter-panel">
      <CategoryGroup path={categoryPath} subCategories={facets.categories} />

      <RangeGroup
        title={t("price.title")}
        minLabel={t("price.min")}
        maxLabel={t("price.max")}
        min={priceText(filters.minPriceCents)}
        max={priceText(filters.maxPriceCents)}
        hint={
          facets.priceRange
            ? t("price.hint", {
                min: formatMoney(BigInt(facets.priceRange.minCents)),
                max: formatMoney(BigInt(facets.priceRange.maxCents)),
              })
            : null
        }
        invalidMessage={t("price.invalid")}
        parse={parsePriceInput}
        onApply={(minPriceCents, maxPriceCents) =>
          change({ minPriceCents, maxPriceCents })
        }
      />

      <CheckList
        title={t("supplier.title")}
        options={facets.suppliers.map((supplier) => ({
          value: supplier.id,
          label: supplier.name,
          count: supplier.count,
        }))}
        selected={filters.supplierIds ?? []}
        onChange={(supplierIds) => change({ supplierIds })}
      />

      {facets.attributes.map((facet) => (
        <AttributeGroup
          key={facet.key}
          facet={facet}
          filter={attributes[facet.key]}
          onChange={(filter) => changeAttribute(facet.key, filter)}
        />
      ))}
    </div>
  );
}
