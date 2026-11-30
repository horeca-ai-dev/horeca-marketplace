/**
 * Translations for e-mails (D6-B3). The worker has no Next.js request, so `getTranslations()` is not available;
 * `createTranslator` is next-intl's plain version of it. Same catalogue as the UI (`messages/sr-Latn-ME.json`,
 * namespace `email`), so there are no hard-coded strings in the templates (CLAUDE.md "Language").
 */
import { createTranslator } from "next-intl";
import messages from "../../../messages/sr-Latn-ME.json";
import { APP_LOCALE } from "@/i18n/config";

export function emailTranslator() {
  return createTranslator({ locale: APP_LOCALE, messages, namespace: "email" });
}

export type EmailTranslator = ReturnType<typeof emailTranslator>;

/**
 * The whole catalogue, for wording the UI already fixes (D8-A2): the purchase-mode texts of the cart, the mode
 * badge, the short units. An e-mail reads those keys instead of keeping a second copy that could drift.
 */
export function sharedTranslator() {
  return createTranslator({ locale: APP_LOCALE, messages });
}

export type SharedTranslator = ReturnType<typeof sharedTranslator>;
