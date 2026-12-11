/**
 * The two RFQ forms (S5-A1, ADR 019): what is typed → the inputs of `createRfqAction` and `submitRfqQuoteAction`.
 * Pure, no React.
 *
 * - Fields hold text. Money goes through `parseMoneyInput` (decimal comma, integer cents — no float, rule 7); whole
 *   numbers are plain digits. The result is then checked by the SAME schemas as the server
 *   (`src/lib/schemas/rfq.ts`), which have the last word.
 * - Messages are catalogue keys: the server's texts are English, users read Montenegrin.
 * - `window` is today and the last allowed day in Podgorica (`YYYY-MM-DD`, from the database clock, read by the
 *   page): a date outside it is refused here as the domain would refuse it. ISO dates compare as strings.
 */
import { z } from "zod";
import { parseMoneyInput } from "@/lib/number-input";
import {
  RFQ_DESCRIPTION_MAX,
  RFQ_LEAD_TIME_MAX_DAYS,
  RFQ_MAX_SUPPLIERS,
  RFQ_NOTE_MAX,
  RFQ_TITLE_MAX,
  createRfqSchema,
  submitRfqQuoteSchema,
  type CreateRfqInput,
  type RfqUnit,
  type SubmitRfqQuoteInput,
} from "@/lib/schemas/rfq";

export { RFQ_MAX_SUPPLIERS };

/** Today and the last allowed day, both included. */
export type DateWindow = { today: string; last: string };

const isoDate = z.iso.date();
const isIsoDate = (text: string) => isoDate.safeParse(text).success;
const inWindow = (date: string, window: DateWindow) =>
  date >= window.today && date <= window.last;

const WHOLE_NUMBER = /^\d{1,9}$/;

/** "12" → 12; anything that is not plain digits (a sign, a comma, a dot, letters, empty) → null. */
function parseWhole(text: string): number | null {
  const trimmed = text.trim();
  return WHOLE_NUMBER.test(trimmed) ? Number(trimmed) : null;
}

// ───────────────────────── the buyer's RFQ ─────────────────────────

export type RfqFormValues = {
  title: string;
  description: string;
  quantity: string;
  unit: RfqUnit;
  /** `YYYY-MM-DD`, as a date input gives it; "" = not chosen. */
  quotesDueOn: string;
  /** "" = not chosen. */
  deliveryLocationId: string;
  supplierOrgIds: readonly string[];
};

export type RfqFieldErrors = {
  title?: `rfq.form.errors.title.${"required" | "tooLong"}`;
  description?: "rfq.form.errors.description.tooLong";
  quantity?: "rfq.form.errors.quantity.invalid";
  quotesDueOn?: `rfq.form.errors.quotesDueOn.${"required" | "range"}`;
  deliveryLocationId?: "rfq.form.errors.location.required";
  supplierOrgIds?: `rfq.form.errors.suppliers.${"required" | "unavailable"}`;
};

export type RfqFormResult =
  { ok: true; input: CreateRfqInput } | { ok: false; errors: RfqFieldErrors };

/**
 * A supplier's checkbox was clicked: the selection without it, or with it — unless the limit is reached, when the
 * selection stays as it is (the form says why the other boxes are off).
 */
export function toggleSupplier(
  selected: readonly string[],
  orgId: string,
): string[] {
  if (selected.includes(orgId)) return selected.filter((id) => id !== orgId);
  if (selected.length >= RFQ_MAX_SUPPLIERS) return [...selected];
  return [...selected, orgId];
}

export function validateRfqForm(
  values: RfqFormValues,
  window: DateWindow,
): RfqFormResult {
  const errors: RfqFieldErrors = {};
  const title = values.title.trim();
  if (title === "") errors.title = "rfq.form.errors.title.required";
  else if (title.length > RFQ_TITLE_MAX) {
    errors.title = "rfq.form.errors.title.tooLong";
  }
  const description = values.description.trim();
  if (description.length > RFQ_DESCRIPTION_MAX) {
    errors.description = "rfq.form.errors.description.tooLong";
  }
  const quantity = parseWhole(values.quantity);
  if (
    quantity === null ||
    !createRfqSchema.shape.quantity.safeParse(quantity).success
  ) {
    errors.quantity = "rfq.form.errors.quantity.invalid";
  }
  if (values.quotesDueOn === "") {
    errors.quotesDueOn = "rfq.form.errors.quotesDueOn.required";
  } else if (
    !isIsoDate(values.quotesDueOn) ||
    !inWindow(values.quotesDueOn, window)
  ) {
    errors.quotesDueOn = "rfq.form.errors.quotesDueOn.range";
  }
  if (values.deliveryLocationId === "") {
    errors.deliveryLocationId = "rfq.form.errors.location.required";
  }
  if (values.supplierOrgIds.length === 0) {
    errors.supplierOrgIds = "rfq.form.errors.suppliers.required";
  }
  if (Object.keys(errors).length > 0 || quantity === null) {
    return { ok: false, errors };
  }

  const input: CreateRfqInput = {
    title,
    // An empty optional field is "not given", not an empty text.
    ...(description === "" ? {} : { description }),
    quantity,
    unit: values.unit,
    quotesDueOn: values.quotesDueOn,
    deliveryLocationId: values.deliveryLocationId,
    supplierOrgIds: [...values.supplierOrgIds],
  };
  // The server's own schema has the last word (more suppliers than allowed, a malformed id from a stale page).
  if (!createRfqSchema.safeParse(input).success) {
    return {
      ok: false,
      errors: { supplierOrgIds: "rfq.form.errors.suppliers.unavailable" },
    };
  }
  return { ok: true, input };
}

// ───────────────────────── the supplier's quote ─────────────────────────

export type QuoteFormValues = {
  price: string;
  /** Basis points as text ("2100"), as the select holds them; "" = not chosen. */
  vatRateBps: string;
  leadTimeDays: string;
  /** `YYYY-MM-DD`; "" = not chosen. */
  validUntil: string;
  note: string;
};

export type QuoteFieldErrors = {
  price?: `products.form.errors.price.${"required" | "invalid" | "range"}`;
  vatRateBps?: `rfq.quote.errors.vat.${"required" | "invalid"}`;
  leadTimeDays?: "rfq.quote.errors.leadTime.invalid";
  validUntil?: `rfq.quote.errors.validUntil.${"required" | "range"}`;
  note?: "rfq.quote.errors.note.tooLong";
};

export type QuoteFormResult =
  | { ok: true; input: SubmitRfqQuoteInput }
  | { ok: false; errors: QuoteFieldErrors };

/** `vatRates` = the platform's rates in basis points (settings), as the page read them. */
export function validateQuoteForm(
  rfqId: string,
  values: QuoteFormValues,
  window: DateWindow,
  vatRates: readonly number[],
): QuoteFormResult {
  const errors: QuoteFieldErrors = {};

  const cents =
    values.price.trim() === "" ? null : parseMoneyInput(values.price);
  if (values.price.trim() === "") {
    errors.price = "products.form.errors.price.required";
  } else if (cents === null) {
    errors.price = "products.form.errors.price.invalid";
  } else if (
    !submitRfqQuoteSchema.shape.unitPriceCents.safeParse(cents).success
  ) {
    errors.price = "products.form.errors.price.range";
  }

  const vatRateBps = parseWhole(values.vatRateBps);
  if (values.vatRateBps === "") {
    errors.vatRateBps = "rfq.quote.errors.vat.required";
  } else if (vatRateBps === null || !vatRates.includes(vatRateBps)) {
    errors.vatRateBps = "rfq.quote.errors.vat.invalid";
  }

  const leadTimeDays = parseWhole(values.leadTimeDays);
  if (leadTimeDays === null || leadTimeDays > RFQ_LEAD_TIME_MAX_DAYS) {
    errors.leadTimeDays = "rfq.quote.errors.leadTime.invalid";
  }

  if (values.validUntil === "") {
    errors.validUntil = "rfq.quote.errors.validUntil.required";
  } else if (
    !isIsoDate(values.validUntil) ||
    !inWindow(values.validUntil, window)
  ) {
    errors.validUntil = "rfq.quote.errors.validUntil.range";
  }

  const note = values.note.trim();
  if (note.length > RFQ_NOTE_MAX) {
    errors.note = "rfq.quote.errors.note.tooLong";
  }

  if (
    Object.keys(errors).length > 0 ||
    cents === null ||
    vatRateBps === null ||
    leadTimeDays === null
  ) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    input: {
      rfqId,
      unitPriceCents: cents,
      vatRateBps,
      leadTimeDays,
      validUntil: values.validUntil,
      ...(note === "" ? {} : { note }),
    },
  };
}
