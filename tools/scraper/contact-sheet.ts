/**
 * The contact sheet (issue 313): one HTML page that shows, per mapping line, our product name next to the shop photo
 * that was saved for it and where it came from — so a person can check ~70 images for fit in a minute.
 *
 * Written next to the images (`.seed-private/images/contact-sheet.html`, never committed) and opened from disk: the
 * images are relative links to the files beside it, nothing is loaded from the shops. Every text is escaped — the shop
 * names come from the shops.
 */
import type { SkuLine, SkuManifest } from "./sku-images";

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );

const link = (url: string) =>
  `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`;

export function renderContactSheet(
  lines: readonly SkuLine[],
  manifest: SkuManifest,
  /** SKU → its image file names in the directory (sku-images.ts → imageFilesBySku). */
  files: ReadonlyMap<string, readonly string[]>,
  generatedAt: Date,
): string {
  let withImage = 0;
  const rows = lines.map((line) => {
    const file = files.get(line.sku)?.[0];
    const record = manifest.images[line.sku];
    const failure = manifest.failures[line.sku];
    let image: string;
    let source: string;
    if (file) {
      withImage += 1;
      image = `<img src="${escapeHtml(file)}" alt="" loading="lazy">`;
      source =
        record && record.file === file
          ? `<b>${escapeHtml(record.shopName)}</b><br>${escapeHtml(record.source)} ${escapeHtml(record.sourceId)}<br>` +
            `product: ${link(record.productUrl)}<br>image: ${link(record.imageUrl)}` +
            (record.licence
              ? `<br>author: ${escapeHtml(record.author ?? "")} · licence: ` +
                (record.licenceUrl
                  ? `<a href="${escapeHtml(record.licenceUrl)}">${escapeHtml(record.licence)}</a>`
                  : escapeHtml(record.licence))
              : "")
          : "placed by hand (no download record)";
      if (line.page === null) {
        source += `<p class="warn">the mapping has no source (-) but this file is there: the seed uses it — delete the file to keep the dummy</p>`;
      } else if (failure) {
        source += `<p class="warn">last attempt failed: ${escapeHtml(failure.reason)}</p>`;
      }
    } else {
      image = `<div class="none">no image — the seed keeps the dummy</div>`;
      source =
        line.page === null
          ? "no source in the mapping (-)"
          : failure
            ? `<p class="warn">${escapeHtml(failure.reason)}</p>listing: ${link(line.page)}`
            : `not downloaded yet<br>listing: ${link(line.page)}`;
    }
    return (
      `<tr id="${escapeHtml(line.sku)}"><td><code>${escapeHtml(line.sku)}</code></td>` +
      `<td>${escapeHtml(line.name)}</td><td>${image}</td><td>${source}</td></tr>`
    );
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Seed images by SKU — contact sheet</title>
<style>
  body { font: 14px/1.4 system-ui, sans-serif; margin: 1.5rem; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border-bottom: 1px solid #ddd; padding: .5rem; text-align: left; vertical-align: top; }
  td:nth-child(2) { max-width: 18rem; }
  td:nth-child(4) { word-break: break-all; font-size: 12px; }
  img, .none { width: 200px; height: 200px; object-fit: contain; background: #f6f6f6; }
  .none { display: flex; align-items: center; justify-content: center; color: #777; text-align: center; }
  .warn { color: #a40000; margin: .25rem 0; }
</style>
</head>
<body>
<h1>Seed images by SKU</h1>
<p>${withImage} of ${lines.length} SKUs have an image · generated ${escapeHtml(generatedAt.toISOString())} ·
a wrong image: fix its line in tools/scraper/sku-images.tsv and re-run with <code>--sku &lt;SKU&gt;</code>.
Shop photos and Commons photos: staging and local only, never production (CC BY / BY-SA need a credits line before any public use).</p>
<table>
<thead><tr><th>SKU</th><th>Our product</th><th>Image</th><th>Source</th></tr></thead>
<tbody>
${rows.join("\n")}
</tbody>
</table>
</body>
</html>
`;
}
