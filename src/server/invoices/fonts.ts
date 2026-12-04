/**
 * The invoice's typeface as base64 strings (D13-A1), for `renderInvoiceHtml(invoice, fonts)`.
 *
 * Two ways to get the same two files, because the worker runs in two ways:
 *  - bundled (`dist/worker.mjs`, the Docker image): esbuild inlines the .woff2 files as base64
 *    (scripts/build-entries.mjs) — the image has no src/app/fonts/;
 *  - unbundled (`pnpm worker:dev`, `pnpm invoice:preview`, Vitest): nothing inlines a .woff2 import, so the files
 *    are read from src/app/fonts/ in the working directory.
 * The imports are dynamic on purpose: a static .woff2 import would stop the unbundled worker at start-up.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { InvoiceFonts } from "./invoice-html";

const LATIN = "schibsted-grotesk-latin-wght-normal.woff2";
const LATIN_EXT = "schibsted-grotesk-latin-ext-wght-normal.woff2";

/** Every woff2 file starts with the bytes "wOF2", which is "d09GMg" in base64. */
const isWoff2 = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith("d09GMg");

async function inlined(): Promise<InvoiceFonts | null> {
  try {
    const [latin, latinExt] = await Promise.all([
      import("@/app/fonts/schibsted-grotesk-latin-wght-normal.woff2"),
      import("@/app/fonts/schibsted-grotesk-latin-ext-wght-normal.woff2"),
    ]);
    // Vite (Vitest) answers such an import with the file's URL, not its content.
    return isWoff2(latin.default) && isWoff2(latinExt.default)
      ? { latin: latin.default, latinExt: latinExt.default }
      : null;
  } catch {
    // Not an error: an unbundled Node cannot import a .woff2 — the files are read from disk instead, and THAT
    // read throws if they are missing.
    return null;
  }
}

async function fromDisk(): Promise<InvoiceFonts> {
  const read = async (file: string) => {
    const base64 = (
      await readFile(resolve(process.cwd(), "src/app/fonts", file))
    ).toString("base64");
    if (!isWoff2(base64)) throw new Error(`${file} is not a woff2 font`);
    return base64;
  };
  return { latin: await read(LATIN), latinExt: await read(LATIN_EXT) };
}

let loaded: Promise<InvoiceFonts> | undefined;

/** Loads the two font files once per process. */
export function loadInvoiceFonts(): Promise<InvoiceFonts> {
  loaded ??= inlined().then((fonts) => fonts ?? fromDisk());
  return loaded;
}
