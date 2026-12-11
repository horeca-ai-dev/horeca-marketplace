"use client";

/**
 * QuantityStepper (DESIGN.md → Components): − / quantity + unit / +.
 *
 * Controlled: the parent owns the quantity, which is always orderable (at least the minimum, a multiple of the
 * step — src/lib/products/quantity.ts). − and + move by one step and switch off at the ends. A typed number is
 * taken when the field loses focus or on Enter: it is rounded down to the step and kept inside the limits, and
 * if that changed what was typed, a short message says so (announced to screen readers).
 *
 * Every change made here is also ANNOUNCED ("Količina: 12 kom", a polite live region): − and + change the
 * number in a field the screen reader is not on, so without it nothing would be heard.
 *
 * In the cart (`onRemove`): at the minimum, − becomes "Uklonite iz korpe" instead of switching off — the way
 * a line goes back to quantity 0 (DESIGN.md → Tile). `dense` is for the catalogue tile, which is too narrow
 * for the unit next to the number (the unit stays in the field's accessible name and in the tile's price).
 *
 * A switched-off button has its reason as text (DESIGN.md → States, "Disabled"; D16-A2). Where − can switch off
 * (no `onRemove`) the line under the stepper ALWAYS states the minimum and the step — not only at the minimum, so
 * nothing moves when the quantity changes; at the top it states the maximum instead.
 *
 * Figures are proportional (DESIGN.md → Figures: the stepper is not a column of amounts).
 */
import { useId, useState } from "react";
import { Minus, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { formatNumber } from "@/lib/format";
import {
  clampQuantity,
  maxQuantity,
  nextQuantity,
  previousQuantity,
  type QuantityRules,
} from "@/lib/products/quantity";
import { cn } from "@/lib/utils";

/** The classes that differ between the roomy and the dense stepper; written out in full for Tailwind. */
const DENSITY = {
  normal: { group: "gap-2", label: "px-3", input: "text-right", unit: "" },
  dense: { group: "gap-1", label: "px-0", input: "text-center", unit: "" },
  "below-lg": {
    group: "gap-1 lg:gap-2",
    label: "px-0 lg:px-3",
    input: "text-center lg:text-right",
    unit: "max-lg:hidden",
  },
} as const;

export function QuantityStepper({
  value,
  onChange,
  rules,
  unitLabel,
  onRemove,
  dense = false,
  className,
}: {
  value: number;
  onChange: (quantity: number) => void;
  rules: QuantityRules;
  /** The short unit next to the number ("kom", "kg"). */
  unitLabel: string;
  /** In the cart: at the minimum, − takes the product out instead of being switched off. */
  onRemove?: () => void;
  /**
   * Narrow places: no visible unit, less padding. `true` — always (the catalogue tile); `"below-lg"` — only below
   * `lg` (the product page: a 176 px stepper in the phone's bottom bar, the full column from `lg`).
   */
  dense?: boolean | "below-lg";
  className?: string;
}) {
  const t = useTranslations("catalogue.product.quantity");
  const density = dense === true ? "dense" : dense || "normal";
  const messageId = useId();
  const limitId = useId();
  // What is being typed; null = the field shows `value`.
  const [draft, setDraft] = useState<string | null>(null);
  const [adjusted, setAdjusted] = useState(false);
  // What the live region says: the quantity after the last change made here.
  const [announced, setAnnounced] = useState("");
  const atMinimum = value <= rules.minOrderQty;
  const removes = onRemove !== undefined && atMinimum;
  const atMaximum = value >= maxQuantity(rules);
  // The reason of a switched-off button, as text (see the top of the file).
  const limit = atMaximum
    ? t("maximum", { max: formatNumber(maxQuantity(rules)), unit: unitLabel })
    : onRemove !== undefined
      ? null
      : t(rules.orderStep > 1 ? "minimumStep" : "minimum", {
          min: formatNumber(rules.minOrderQty),
          step: formatNumber(rules.orderStep),
          unit: unitLabel,
        });

  const announce = (quantity: number) =>
    setAnnounced(t("announce", { qty: quantity, unit: unitLabel }));

  const set = (quantity: number) => {
    setDraft(null);
    setAdjusted(false);
    announce(quantity);
    onChange(quantity);
  };

  const commit = () => {
    if (draft === null) return;
    const typed = Number(draft.trim());
    const quantity = clampQuantity(
      draft.trim() === "" ? Number.NaN : typed,
      rules,
    );
    setDraft(null);
    setAdjusted(quantity !== typed);
    announce(quantity);
    onChange(quantity);
  };

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div
        role="group"
        aria-label={t("label")}
        // Dense: every pixel goes to the number — in a 156 px tile two 44 px buttons leave it little room.
        className={cn("flex", DENSITY[density].group)}
      >
        <Button
          type="button"
          size="icon"
          aria-label={removes ? t("remove") : t("decrease")}
          disabled={atMinimum && !removes}
          aria-describedby={atMinimum && !removes ? limitId : undefined}
          onClick={() =>
            removes ? onRemove() : set(previousQuantity(value, rules))
          }
        >
          <Icon icon={removes ? Trash2 : Minus} size={16} />
        </Button>
        <label
          className={cn(
            "flex h-(--control-h) min-w-0 flex-1 items-center gap-1 rounded-md border border-input bg-background text-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring",
            DENSITY[density].label,
          )}
        >
          <span className="sr-only">{t("input", { unit: unitLabel })}</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={draft ?? String(value)}
            aria-describedby={adjusted ? messageId : undefined}
            onChange={(event) =>
              setDraft(event.target.value.replace(/\D/g, "").slice(0, 7))
            }
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit();
            }}
            className={cn(
              "w-full min-w-0 bg-transparent font-medium outline-none",
              DENSITY[density].input,
            )}
          />
          {dense === true ? null : (
            <span
              aria-hidden="true"
              className={cn(
                "shrink-0 text-muted-foreground",
                DENSITY[density].unit,
              )}
            >
              {unitLabel}
            </span>
          )}
        </label>
        <Button
          type="button"
          size="icon"
          aria-label={t("increase")}
          disabled={atMaximum}
          aria-describedby={atMaximum ? limitId : undefined}
          onClick={() => set(nextQuantity(value, rules))}
        >
          <Icon icon={Plus} size={16} />
        </Button>
      </div>
      {/* The "adjusted" message states the same limits: one line at a time, so the height stays. */}
      {limit && !adjusted ? (
        <p id={limitId} className="text-xs text-muted-foreground">
          {limit}
        </p>
      ) : null}
      <p
        id={messageId}
        role="status"
        className={cn("text-xs text-muted-foreground", !adjusted && "sr-only")}
      >
        {adjusted
          ? t("adjusted", { min: rules.minOrderQty, step: rules.orderStep })
          : ""}
      </p>
      <p role="status" className="sr-only">
        {announced}
      </p>
    </div>
  );
}
