/**
 * Writes the sample import CSVs (D10-A4) to docs/samples/csv/ — `pnpm samples:csv`. Run it after changing the seed
 * products of the sample category; src/server/db/seed/sample-csv.test.ts fails while the committed files are stale.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  cleanSampleCsv,
  errorsSampleCsv,
  SAMPLE_CLEAN_FILE,
  SAMPLE_ERRORS_FILE,
} from "@/server/db/seed/sample-csv";

const dir = resolve(import.meta.dirname, "../docs/samples/csv");
mkdirSync(dir, { recursive: true });
writeFileSync(resolve(dir, SAMPLE_CLEAN_FILE), cleanSampleCsv());
writeFileSync(resolve(dir, SAMPLE_ERRORS_FILE), errorsSampleCsv());
console.log(`wrote ${SAMPLE_CLEAN_FILE} and ${SAMPLE_ERRORS_FILE} to ${dir}`);
