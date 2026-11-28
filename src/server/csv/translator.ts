/**
 * Texts of the CSV import (report lines, file errors) — the same catalogue as the UI, namespace `csv`, through
 * next-intl's `createTranslator` (no Next.js request in a worker). See src/server/email/translator.ts.
 */
import { createTranslator } from "next-intl";
import messages from "../../../messages/sr-Latn-ME.json";
import { APP_LOCALE } from "@/i18n/config";

export function csvTranslator() {
  return createTranslator({ locale: APP_LOCALE, messages, namespace: "csv" });
}

export type CsvTranslator = ReturnType<typeof csvTranslator>;
