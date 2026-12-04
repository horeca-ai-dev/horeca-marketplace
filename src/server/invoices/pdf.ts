/**
 * HTML → PDF with the worker image's Chromium (D13-B1; the launch was proven on staging by the PDF probe, D5-A4:
 * src/pdf-probe.ts). Only the worker calls this, outside any transaction (rule 11).
 *
 * One browser per call, always closed: invoices are rare, and a browser kept open would hold memory inside the
 * worker's `mem_limit` between jobs. The worker takes one `invoice.render` job at a time.
 *
 * The page is HTML WE build (renderInvoiceHtml: every value escaped, fonts as `data:` URLs). Even so the network is
 * off twice — an offline context and every request aborted — so nothing from outside ever reaches the renderer; that
 * is also why running Chromium without its sandbox is acceptable here (see pdf-probe.ts). Do not reuse this for
 * pages that load anything.
 *
 * Paging is the template's CSS (A4 `@page`, the "Strana N od M" margin box), so `page.pdf()` gets NO header / footer
 * template and no margins — Playwright's own would print a second footer (D13-A1).
 */
import { chromium } from "playwright";

const LAUNCH_TIMEOUT_MS = 30_000;
const PAGE_TIMEOUT_MS = 15_000;

/** What the job needs; tests pass their own instead of starting Chromium. */
export type RenderPdf = (html: string) => Promise<Buffer>;

export const renderPdf: RenderPdf = async (html) => {
  const browser = await chromium.launch({
    headless: true,
    timeout: LAUNCH_TIMEOUT_MS,
    chromiumSandbox: false,
    // /dev/shm is 64 MB under Docker; no GPU in the container.
    args: ["--disable-dev-shm-usage", "--disable-gpu"],
  });
  try {
    const context = await browser.newContext({ offline: true });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(PAGE_TIMEOUT_MS);
    await page.setContent(html, { waitUntil: "load" });
    // Printing before the fonts are decoded would print the fallback face.
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    return await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
  } finally {
    await browser.close().catch(() => undefined);
  }
};
