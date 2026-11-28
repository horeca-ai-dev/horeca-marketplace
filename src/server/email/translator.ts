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
