"use client";

/**
 * „Cijene za kupce“ of the price editor (stretch S1, S1-A1; matrix: buyerPrice.manage): every period of every
 * buyer for this product, a short dialog to add one, and a confirmation to delete one.
 *
 * - A buyer price is never edited (ADR 017): a correction is delete + add, and the dialog says so.
 * - The buyers offered are the supplier's ACTIVE contracts, read by the page; the domain checks again (409
 *   BUYER_PRICE_AGREEMENT_REQUIRED). Without one the add button is off and the reason is next to it.
 * - The table is short and has no sorting or paging, so nothing is kept in the URL. Its frame is the tables'
 *   one frame, also when empty. Amounts and dates stack: right-aligned, tabular figures.
 * - The dialog's submit is the dialog's one green button (as LedgerDialog); the button that opens it is
 *   secondary. The destructive button exists only in the confirmation.
 * - Overlap and "no contract" stay inside the dialog; a stale page (the product archived, the price already
 *   gone) closes it, says why in a toast and reads the page again.
 */
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/domain/empty-state";
import { Field } from "@/components/domain/form/field";
import { TextField } from "@/components/domain/form/text-field";
import { useActionSubmit } from "@/components/domain/form/use-action-submit";
import { MoneyText } from "@/components/domain/money-text";
import { TABLE_FRAME } from "@/components/domain/page-skeleton";
import { ToneBadge } from "@/components/domain/status-badge/tone-badge";
import { TEXT_LINK } from "@/components/domain/text-link";
import { byId } from "@/components/domain/focus-targets";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  focusAfterClose,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatIsoDate } from "@/lib/pricing/display";
import {
  notLowerThanBase,
  pricingFailure,
  validateBuyerPrice,
  type BuyerPriceFieldErrors,
  type BuyerPriceValues,
  type PricingErrorKey,
} from "@/lib/pricing/price-forms";
import type { BuyerPriceState, BuyerPriceView } from "@/lib/schemas/pricing";
import {
  createBuyerPriceAction,
  deleteBuyerPriceAction,
} from "@/server/actions/prices";

const CONTRACTS_HREF = "/dobavljac/ugovori";

const STATE_TONE = {
  current: "positive",
  upcoming: "progress",
  ended: "neutral",
} as const satisfies Record<BuyerPriceState, string>;

const END = "text-right tabular-nums";

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );
}

type Buyer = { id: string; name: string };

export function BuyerPrices({
  productId,
  basePriceCents,
  prices,
  buyers,
  today,
  readOnly,
}: {
  productId: string;
  basePriceCents: number;
  /** Every period, by buyer name. */
  prices: BuyerPriceView[];
  /** The buyers with an active contract. */
  buyers: Buyer[];
  /** Today in Podgorica, `YYYY-MM-DD` (the server's clock). */
  today: string;
  readOnly: boolean;
}) {
  const t = useTranslations();
  const [adding, setAdding] = useState(false);
  const [toDelete, setToDelete] = useState<BuyerPriceView | null>(null);
  const noBuyers = buyers.length === 0;

  return (
    <section aria-labelledby="buyer-prices" className="flex flex-col gap-4">
      <div>
        <h2 id="buyer-prices" tabIndex={-1} className="text-xl">
          {t("products.prices.buyerPrices.title")}
        </h2>
        <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">
          {t("products.prices.buyerPrices.description")}
        </p>
      </div>
      <div className={TABLE_FRAME}>
        {prices.length === 0 ? (
          <EmptyState message={t("products.prices.buyerPrices.empty")} />
        ) : (
          <Table aria-labelledby="buyer-prices">
            <TableHeader>
              <TableRow>
                <TableHead>
                  {t("products.prices.buyerPrices.columns.buyer")}
                </TableHead>
                <TableHead className="text-right">
                  {t("products.prices.buyerPrices.columns.price")}
                </TableHead>
                <TableHead className="text-right">
                  {t("products.prices.buyerPrices.columns.validFrom")}
                </TableHead>
                <TableHead className="text-right">
                  {t("products.prices.buyerPrices.columns.validTo")}
                </TableHead>
                <TableHead>
                  {t("products.prices.buyerPrices.columns.state")}
                </TableHead>
                {readOnly ? null : (
                  <TableHead>
                    <span className="sr-only">
                      {t("products.prices.buyerPrices.columns.actions")}
                    </span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {prices.map((price) => (
                <TableRow key={price.id} className="h-(--row-h-compact)">
                  <TableCell className="font-medium">
                    {price.buyerName}
                  </TableCell>
                  <TableCell>
                    <MoneyText cents={BigInt(price.unitPriceCents)} tabular />
                  </TableCell>
                  <TableCell className={END}>
                    {formatIsoDate(price.validFrom)}
                  </TableCell>
                  <TableCell className={END}>
                    {price.validTo === null
                      ? t("products.prices.buyerPrices.openEnded")
                      : formatIsoDate(price.validTo)}
                  </TableCell>
                  <TableCell>
                    <ToneBadge tone={STATE_TONE[price.state]}>
                      {t(`products.prices.buyerPrices.state.${price.state}`)}
                    </ToneBadge>
                  </TableCell>
                  {readOnly ? null : (
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        aria-label={t(
                          "products.prices.buyerPrices.deleteLabel",
                          {
                            buyer: price.buyerName,
                            from: formatIsoDate(price.validFrom),
                          },
                        )}
                        onClick={() => setToDelete(price)}
                      >
                        {t("products.prices.buyerPrices.delete")}
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      {readOnly ? null : (
        <div className="flex flex-col items-start gap-2">
          <Button
            type="button"
            disabled={noBuyers}
            aria-describedby={noBuyers ? "buyer-prices-no-buyers" : undefined}
            onClick={() => setAdding(true)}
          >
            {t("products.prices.buyerPrices.add")}
          </Button>
          {noBuyers ? (
            <p
              id="buyer-prices-no-buyers"
              className="max-w-[70ch] text-sm text-muted-foreground"
            >
              {t("products.prices.buyerPrices.noBuyers")}{" "}
              <Link href={CONTRACTS_HREF} className={TEXT_LINK}>
                {t("products.prices.buyerPrices.contractsLink")}
              </Link>
            </p>
          ) : null}
        </div>
      )}
      {adding ? (
        // Mounted only while open: every opening starts from an empty form.
        <AddBuyerPriceDialog
          productId={productId}
          basePriceCents={basePriceCents}
          buyers={buyers}
          today={today}
          onClose={() => setAdding(false)}
        />
      ) : null}
      <DeleteBuyerPriceDialog
        price={toDelete}
        onClose={() => setToDelete(null)}
      />
    </section>
  );
}

function AddBuyerPriceDialog({
  productId,
  basePriceCents,
  buyers,
  today,
  onClose,
}: {
  productId: string;
  basePriceCents: number;
  buyers: Buyer[];
  today: string;
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [values, setValues] = useState<BuyerPriceValues>({
    // One contract: nothing to choose.
    buyerOrgId: buyers.length === 1 ? buyers[0]!.id : "",
    price: "",
    validFrom: today,
    validTo: "",
  });
  const [errors, setErrors] = useState<BuyerPriceFieldErrors>({});
  const [formError, setFormError] = useState<PricingErrorKey | null>(null);
  const set = (field: keyof BuyerPriceValues, value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  const { submit, pending } = useActionSubmit(createBuyerPriceAction, {
    onSuccess(created) {
      onClose();
      notify.success(
        t("products.prices.buyerPrices.dialog.created", {
          buyer: created.buyerName,
        }),
      );
      router.refresh();
    },
    onFailure(failure) {
      const { key, fields, stale } = pricingFailure(failure);
      if (stale) {
        onClose();
        notify.error(t(key));
        router.refresh();
        return;
      }
      setErrors(fields);
      setFormError(key);
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const result = validateBuyerPrice(productId, values, today);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    void submit(result.input);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent
        closeLabel={t("products.prices.buyerPrices.dialog.cancel")}
      >
        <form noValidate onSubmit={onSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>
              {t("products.prices.buyerPrices.dialog.title")}
            </DialogTitle>
            <DialogDescription>
              {t("products.prices.buyerPrices.dialog.description")}
            </DialogDescription>
          </DialogHeader>
          <Field
            id="buyer-price-buyer"
            label={t("products.prices.buyerPrices.dialog.buyer.label")}
            error={errors.buyerOrgId ? t(errors.buyerOrgId) : undefined}
            required
          >
            {(control) => (
              <Select
                value={values.buyerOrgId}
                onValueChange={(value) => set("buyerOrgId", value)}
                disabled={pending}
              >
                <SelectTrigger {...control}>
                  <SelectValue
                    placeholder={t(
                      "products.prices.buyerPrices.dialog.buyer.placeholder",
                    )}
                  />
                </SelectTrigger>
                <SelectContent>
                  {buyers.map((buyer) => (
                    <SelectItem key={buyer.id} value={buyer.id}>
                      {buyer.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          <div>
            <TextField
              id="buyer-price-price"
              label={t("products.prices.buyerPrices.dialog.price.label")}
              value={values.price}
              onChange={(event) => set("price", event.target.value)}
              error={errors.price ? t(errors.price) : undefined}
              inputMode="decimal"
              autoComplete="off"
              required
              disabled={pending}
              className="pr-10"
              aria-describedby="buyer-price-price-unit"
              trailing={
                <span
                  id="buyer-price-price-unit"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground"
                >
                  €
                </span>
              }
            />
            {notLowerThanBase(values.price, basePriceCents) ? (
              <p className="mt-1 text-sm font-medium">
                {t("products.prices.buyerPrices.notLower")}
              </p>
            ) : null}
          </div>
          <div className="grid items-start gap-4 md:grid-cols-2">
            <TextField
              id="buyer-price-valid-from"
              type="date"
              label={t("products.prices.buyerPrices.dialog.validFrom.label")}
              value={values.validFrom}
              onChange={(event) => set("validFrom", event.target.value)}
              error={errors.validFrom ? t(errors.validFrom) : undefined}
              required
              disabled={pending}
            />
            <TextField
              id="buyer-price-valid-to"
              type="date"
              label={t("products.prices.buyerPrices.dialog.validTo.label")}
              help={t("products.prices.buyerPrices.dialog.validTo.help")}
              value={values.validTo}
              min={today}
              onChange={(event) => set("validTo", event.target.value)}
              error={errors.validTo ? t(errors.validTo) : undefined}
              disabled={pending}
            />
          </div>
          {formError ? (
            <p
              role="alert"
              className="rounded-md bg-negative-bg p-3 text-sm text-negative-text"
            >
              {t(formError)}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" onClick={onClose} disabled={pending}>
              {t("products.prices.buyerPrices.dialog.cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={pending}>
              {pending ? (
                <>
                  <Spinner />
                  {t("products.prices.buyerPrices.dialog.submitting")}
                </>
              ) : (
                t("products.prices.buyerPrices.dialog.submit")
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteBuyerPriceDialog({
  price,
  onClose,
}: {
  /** The price to delete; null = the dialog is closed. */
  price: BuyerPriceView | null;
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [error, setError] = useState<PricingErrorKey | null>(null);
  const buyer = price?.buyerName ?? "";

  const close = () => {
    setError(null);
    onClose();
  };
  const { submit, pending } = useActionSubmit(deleteBuyerPriceAction, {
    onSuccess() {
      // The deleted row takes its „Obrišite" with it: focus goes to the section's heading.
      focusAfterClose(() => byId("buyer-prices"));
      close();
      notify.success(
        t("products.prices.buyerPrices.deleteDialog.deleted", { buyer }),
      );
      router.refresh();
    },
    onFailure(failure) {
      const { key, stale } = pricingFailure(failure);
      if (stale) {
        close();
        notify.error(t(key));
        router.refresh();
        return;
      }
      setError(key);
    },
  });

  return (
    <Dialog
      open={price !== null}
      onOpenChange={(open) => !open && !pending && close()}
    >
      <DialogContent
        closeLabel={t("products.prices.buyerPrices.deleteDialog.cancel")}
      >
        <DialogHeader>
          <DialogTitle>
            {t("products.prices.buyerPrices.deleteDialog.title", { buyer })}
          </DialogTitle>
          <DialogDescription>
            {t("products.prices.buyerPrices.deleteDialog.description")}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p
            role="alert"
            className="rounded-md bg-negative-bg p-3 text-sm text-negative-text"
          >
            {t(error)}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" onClick={close} disabled={pending}>
            {t("products.prices.buyerPrices.deleteDialog.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={pending || price === null}
            onClick={() => price && void submit({ buyerPriceId: price.id })}
          >
            {pending ? (
              <>
                <Spinner />
                {t("products.prices.buyerPrices.deleteDialog.deleting")}
              </>
            ) : (
              t("products.prices.buyerPrices.deleteDialog.confirm")
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
