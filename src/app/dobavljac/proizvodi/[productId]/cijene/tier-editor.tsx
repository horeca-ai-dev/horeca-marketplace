"use client";

/**
 * „Količinske cijene“ of the price editor (stretch S1, S1-A1; matrix: priceTier.manage): up to 5 rows of "from
 * this quantity of ONE cart line, this net unit price". The whole list is saved at once (`setPriceTiersAction`
 * replaces it; no rows = no tiers), so "edit" and "delete" are the same save.
 *
 * - Fields hold text; `validateTierRows` (src/lib/pricing/price-forms.ts) turns it into the action's input with the
 *   server's schema. Plain state, like the other short forms: the rows come and go.
 * - Each row is a fieldset („Nivo 1“), so two fields with the same label are told apart by a screen reader.
 * - A price that is not below the base price is allowed by the domain; the row says so, it does not block.
 * - The save button is the page's one solid green button. A disabled "Dodajte nivo" states its reason in text.
 * - „Uklonite" removes its own row: focus goes to the next row's „Uklonite", else the previous one's, else to
 *   "Dodajte nivo" (D20-A1). The row goes at once, so this is done in the click itself.
 */
import { useRef, useState, type FormEvent, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { TextField } from "@/components/domain/form/text-field";
import { useActionSubmit } from "@/components/domain/form/use-action-submit";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import { formatNumber } from "@/lib/format";
import { moneyInputText } from "@/lib/number-input";
import {
  MAX_ORDER_QUANTITY,
  MAX_PRICE_TIERS,
  PRICE_TIER_MIN_QUANTITY,
  notLowerThanBase,
  pricingFailure,
  validateTierRows,
  type PricingErrorKey,
  type TierRow,
  type TierRowErrors,
} from "@/lib/pricing/price-forms";
import type { PriceTier } from "@/lib/schemas/pricing";
import { setPriceTiersAction } from "@/server/actions/prices";

/** What sits over the end of a control (the unit, the currency); part of the field's description. */
function Trailing({ id, text }: { id: string; text: string }) {
  return (
    <span
      id={id}
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground"
    >
      {text}
    </span>
  );
}

/** Saved tiers → the form's rows, with ids from `firstId` on. */
const toRows = (list: readonly PriceTier[], firstId: number): TierRow[] =>
  list.map((tier, index) => ({
    id: firstId + index,
    minQuantity: String(tier.minQuantity),
    price: moneyInputText(tier.unitPriceCents),
  }));

export function TierEditor({
  productId,
  basePriceCents,
  tiers,
  unit,
  readOnly,
}: {
  productId: string;
  basePriceCents: number;
  /** The saved tiers, lowest quantity first. */
  tiers: PriceTier[];
  /** The product's unit, short („kom“). */
  unit: string;
  readOnly: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [rows, setRows] = useState<TierRow[]>(() => toRows(tiers, 0));
  // Row ids only grow, so a new row never takes over the fields (and the focus) of a removed one.
  const [nextId, setNextId] = useState(tiers.length);
  const [errors, setErrors] = useState<Record<number, TierRowErrors>>({});
  const [formError, setFormError] = useState<PricingErrorKey | null>(null);

  const { submit, pending } = useActionSubmit(setPriceTiersAction, {
    onSuccess(saved) {
      // The server's answer is the list as stored (sorted by quantity).
      setRows(toRows(saved, nextId));
      setNextId(nextId + saved.length);
      notify.success(t("products.prices.tiers.saved"));
      router.refresh();
    },
    onFailure(failure) {
      const { key, stale } = pricingFailure(failure);
      setFormError(key);
      if (stale) router.refresh();
    },
  });

  const addButton = useRef<HTMLButtonElement>(null);

  function remove(event: MouseEvent<HTMLButtonElement>, id: number) {
    const button = event.currentTarget;
    const all = [
      ...(button.form?.querySelectorAll<HTMLElement>("[data-tier-remove]") ??
        []),
    ];
    const at = all.indexOf(button);
    // These stay (rows are keyed by id); the add button is enabled whenever a row can be removed.
    (all[at + 1] ?? all[at - 1] ?? addButton.current)?.focus();
    setRows((current) => current.filter((other) => other.id !== id));
    // Row errors are kept by index: after a removal they would point at other rows.
    setErrors({});
  }

  const disabled = readOnly || pending;
  const full = rows.length >= MAX_PRICE_TIERS;

  function change(id: number, field: "minQuantity" | "price", value: string) {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
    );
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (readOnly) return;
    setFormError(null);
    const result = validateTierRows(productId, rows);
    if (!result.ok) {
      setErrors(result.errors);
      setFormError("products.prices.errors.validation");
      return;
    }
    setErrors({});
    void submit(result.input);
  }

  return (
    <section aria-labelledby="price-tiers" className="flex flex-col gap-4">
      <div>
        <h2 id="price-tiers" className="text-xl">
          {t("products.prices.tiers.title")}
        </h2>
        <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">
          {t("products.prices.tiers.description", { max: MAX_PRICE_TIERS })}
        </p>
      </div>
      <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("products.prices.tiers.empty")}
          </p>
        ) : null}
        {rows.map((row, index) => {
          const n = index + 1;
          const rowErrors = errors[index] ?? {};
          const quantityId = `tier-${row.id}-quantity`;
          const priceId = `tier-${row.id}-price`;
          return (
            <fieldset key={row.id} className="flex flex-col gap-2">
              <legend className="mb-2 text-base font-medium">
                {t("products.prices.tiers.level", { n })}
              </legend>
              <div className="grid items-start gap-4 md:grid-cols-[10rem_12rem_auto]">
                <TextField
                  id={quantityId}
                  label={t("products.prices.tiers.minQuantity")}
                  value={row.minQuantity}
                  onChange={(event) =>
                    change(row.id, "minQuantity", event.target.value)
                  }
                  error={
                    rowErrors.minQuantity
                      ? t(rowErrors.minQuantity, {
                          min: PRICE_TIER_MIN_QUANTITY,
                          max: formatNumber(MAX_ORDER_QUANTITY),
                        })
                      : undefined
                  }
                  inputMode="numeric"
                  autoComplete="off"
                  required
                  requiredMark={false}
                  disabled={disabled}
                  className="pr-12"
                  aria-describedby={`${quantityId}-unit`}
                  trailing={<Trailing id={`${quantityId}-unit`} text={unit} />}
                />
                <TextField
                  id={priceId}
                  label={t("products.prices.tiers.price")}
                  value={row.price}
                  onChange={(event) =>
                    change(row.id, "price", event.target.value)
                  }
                  error={rowErrors.price ? t(rowErrors.price) : undefined}
                  inputMode="decimal"
                  autoComplete="off"
                  required
                  requiredMark={false}
                  disabled={disabled}
                  className="pr-10"
                  aria-describedby={`${priceId}-unit`}
                  trailing={<Trailing id={`${priceId}-unit`} text="€" />}
                />
                {readOnly ? null : (
                  // Level with the controls: a label (20 px line) and its 4 px gap are above them.
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={pending}
                    data-tier-remove=""
                    aria-label={t("products.prices.tiers.removeLabel", { n })}
                    onClick={(event) => remove(event, row.id)}
                    className="justify-self-start md:mt-6"
                  >
                    {t("products.prices.tiers.remove")}
                  </Button>
                )}
              </div>
              {notLowerThanBase(row.price, basePriceCents) ? (
                <p className="text-sm font-medium">
                  {t("products.prices.tiers.notLower")}
                </p>
              ) : null}
            </fieldset>
          );
        })}
        {readOnly ? null : (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button
                ref={addButton}
                type="button"
                disabled={pending || full}
                onClick={() => {
                  setRows((current) => [
                    ...current,
                    { id: nextId, minQuantity: "", price: "" },
                  ]);
                  setNextId(nextId + 1);
                }}
              >
                {t("products.prices.tiers.add")}
              </Button>
              {full ? (
                <p className="text-sm text-muted-foreground">
                  {t("products.prices.tiers.maxReached", {
                    max: MAX_PRICE_TIERS,
                  })}
                </p>
              ) : null}
            </div>
            <div aria-live="polite">
              {formError ? (
                <p
                  role="alert"
                  className="rounded-md bg-negative-bg p-3 text-sm text-negative-text"
                >
                  {t(formError)}
                </p>
              ) : null}
            </div>
            <div>
              <Button
                type="submit"
                variant="primary"
                disabled={pending}
                className="w-full sm:w-auto"
              >
                {pending ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                    />
                    {t("products.prices.tiers.saving")}
                  </>
                ) : (
                  t("products.prices.tiers.submit")
                )}
              </Button>
            </div>
          </>
        )}
      </form>
    </section>
  );
}
