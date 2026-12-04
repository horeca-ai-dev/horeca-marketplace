/**
 * Writes the fixture pro-forma (src/server/invoices/fixture.ts) as one HTML file — `pnpm invoice:preview [out.html]`
 * (D13-A1). Open the file in Chromium and use the print preview (Ctrl+P, A4, "Headers and footers" OFF, "Background
 * graphics" on) to see the pages as the PDF job will print them. No app, database or network is involved.
 */
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fixtureInvoice } from "@/server/invoices/fixture";
import { loadInvoiceFonts } from "@/server/invoices/fonts";
import { renderInvoiceHtml } from "@/server/invoices/invoice-html";

async function main() {
  const out = resolve(
    process.argv[2] ?? resolve(tmpdir(), "horeca-invoice-preview.html"),
  );
  writeFileSync(
    out,
    renderInvoiceHtml(fixtureInvoice(), await loadInvoiceFonts()),
  );
  console.log(`wrote ${out}`);
}

void main();
