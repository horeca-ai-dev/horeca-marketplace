/**
 * Translations for the pro-forma invoice (D13-A1): namespace `invoice` of the UI's catalogue, plus the whole
 * catalogue for wording the UI already fixes (the short units). No Next.js request exists in the worker, so this is
 * next-intl's plain `createTranslator` — see src/server/email/translator.ts.
 */
import { createTranslator } from "next-intl";
import messages from "../../../messages/sr-Latn-ME.json";
import { APP_LOCALE } from "@/i18n/config";

export function invoiceTranslator() {
  return createTranslator({
    locale: APP_LOCALE,
    messages,
    namespace: "invoice",
  });
}

export function sharedTranslator() {
  return createTranslator({ locale: APP_LOCALE, messages });
}
