"use client";

/**
 * QuantityStepper (DESIGN.md → Components): − / quantity + unit / +.
 *
 * Controlled: the parent owns the quantity, which is always orderable (at least the minimum, a multiple of the
 * step — src/lib/products/quantity.ts). − and + move by one step and switch off at the ends. A typed number is
 * taken when the field loses focus or on Enter: it is rounded down to the step and kept inside the limits, and
 * if that changed what was typed, a short message says so (announced to screen readers).
 *
 * Figures are proportional (DESIGN.md → Figures: the stepper is not a column of amounts).
 */
import { useId, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  clampQuantity,
  maxQuantity,
  nextQuantity,
  previousQuantity,
  type QuantityRules,
} from "@/lib/products/quantity";
import { cn } from "@/lib/utils";

export function QuantityStepper({
  value,
  onChange,
  rules,
  unitLabel,
  className,
}: {
  value: number;
  onChange: (quantity: number) => void;
  rules: QuantityRules;
  /** The short unit next to the number ("kom", "kg"). */
  unitLabel: string;
  className?: string;
}) {
  const t = useTranslations("catalogue.product.quantity");
  const messageId = useId();
  // What is being typed; null = the field shows `value`.
  const [draft, setDraft] = useState<string | null>(null);
  const [adjusted, setAdjusted] = useState(false);

  const set = (quantity: number) => {
    setDraft(null);
    setAdjusted(false);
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
    onChange(quantity);
  };

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div role="group" aria-label={t("label")} className="flex gap-2">
        <Button
          type="button"
          size="icon"
          aria-label={t("decrease")}
          disabled={value <= rules.minOrderQty}
          onClick={() => set(previousQuantity(value, rules))}
        >
          <Icon icon={Minus} size={16} />
        </Button>
        <label className="flex h-(--control-h) min-w-0 flex-1 items-center gap-1 rounded-md border border-input bg-background px-3 text-sm focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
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
            className="w-full min-w-0 bg-transparent text-right font-medium outline-none"
          />
          <span aria-hidden="true" className="shrink-0 text-muted-foreground">
            {unitLabel}
          </span>
        </label>
        <Button
          type="button"
          size="icon"
          aria-label={t("increase")}
          disabled={value >= maxQuantity(rules)}
          onClick={() => set(nextQuantity(value, rules))}
        >
          <Icon icon={Plus} size={16} />
        </Button>
      </div>
      <p
        id={messageId}
        role="status"
        className={cn("text-xs text-muted-foreground", !adjusted && "sr-only")}
      >
        {adjusted
          ? t("adjusted", { min: rules.minOrderQty, step: rules.orderStep })
          : ""}
      </p>
    </div>
  );
}
