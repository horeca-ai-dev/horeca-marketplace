/**
 * Wikimedia Commons (issue 313) — freely licensed photos for the seed SKUs the shops do not sell.
 *
 * Only PAGES that commons.wikimedia.org's robots.txt allows: a file page (`/wiki/File:…`) and a category page
 * (`/wiki/Category:…`, to find candidates). The API (`/w/api.php`) and `Special:` pages are disallowed there, so they
 * are not used. The image is the ORIGINAL on upload.wikimedia.org (its robots.txt allows it); the previews live on
 * thumb.wikimedia.org, whose robots.txt redirects to another host — so the client treats that host as off limits.
 *
 * A file page carries machine-readable licence data (`licensetpl_short`, `licensetpl_link`, `licensetpl_attr_req`) and
 * the author in the information table (`fileinfotpl_aut`). Markup checked on 08.12.2026;
 * fixtures/commons-file.html.txt mirrors it with a fictional file.
 */
import { absoluteUrl, decodeEntities, textOf } from "../html";

export const COMMONS_ORIGIN = "https://commons.wikimedia.org";

export type CommonsLicence = {
  /** e.g. `CC0`, `Public domain`, `CC BY-SA 3.0 pl`. */
  short: string;
  url: string | null;
  attributionRequired: boolean;
};

export type CommonsFile = {
  /** `File:Name.jpg` — unique on Commons; the key for "one photo per SKU". */
  title: string;
  /** The original on upload.wikimedia.org. */
  imageUrl: string;
  /** "" when the page has no machine-readable author (then only a licence without credit can be used). */
  author: string;
  /** Every licence the page offers, in page order (a file can be dual-licensed). */
  licences: CommonsLicence[];
  /** From "file size: 2.62 MB"; null if the page does not say. */
  sizeBytes: number | null;
};

/** CC0 and public domain need no credit; CC BY / BY-SA (2.0–4.0, ported ones included) need author + licence. */
const NO_CREDIT = /^(CC0(\s+1\.0)?|Public domain)$/i;
const CC_BY = /^CC BY (2\.0|2\.5|3\.0|4\.0)(\s+[a-z-]+)?$/i;
const CC_BY_SA = /^CC BY-SA (2\.0|2\.5|3\.0|4\.0)(\s+[a-z-]+)?$/i;

/** The licence we use: the first without a credit requirement, else CC BY, else CC BY-SA, else null (refused). */
export const needsCredit = (licence: CommonsLicence) =>
  !NO_CREDIT.test(licence.short);

export function chooseLicence(
  licences: readonly CommonsLicence[],
): CommonsLicence | null {
  return (
    licences.find((l) => NO_CREDIT.test(l.short)) ??
    licences.find((l) => CC_BY.test(l.short)) ??
    licences.find((l) => CC_BY_SA.test(l.short)) ??
    null
  );
}

export const isFilePage = (url: string) => {
  const u = new URL(url);
  return u.origin === COMMONS_ORIGIN && /^\/wiki\/File:[^/]+$/.test(u.pathname);
};

const hidden = (cls: string) =>
  new RegExp(
    `class="licensetpl(?:&#95;|_)${cls}"[^>]*>([\\s\\S]*?)</span>`,
    "g",
  );

function licences(body: string): CommonsLicence[] {
  // One element with the class `licensetpl` per licence (a template such as {{self}} can hold several, and there is
  // not always a wrapper around them); its hidden fields follow it.
  return body
    .split(/class="[^"]*\blicensetpl"/)
    .slice(1)
    .flatMap((block) => {
      const short = [...block.matchAll(hidden("short"))][0]?.[1];
      if (!short) return [];
      const link = [...block.matchAll(hidden("link"))][0]?.[1];
      const attr = [...block.matchAll(hidden("attr(?:&#95;|_)req"))][0]?.[1];
      return [
        {
          short: textOf(short),
          url: link ? textOf(link) : null,
          attributionRequired: attr ? textOf(attr) !== "false" : true,
        },
      ];
    });
}

function sizeBytes(body: string): number | null {
  const m = /file size: ([\d.,]+) (bytes|KB|MB)/.exec(body);
  if (!m) return null;
  const value = Number(m[1]!.replace(/,/g, ""));
  const unit = { bytes: 1, KB: 1024, MB: 1024 * 1024 }[
    m[2] as "bytes" | "KB" | "MB"
  ];
  return Number.isFinite(value) ? Math.round(value * unit) : null;
}

/** A file page → what we need, or null without a link to the original on upload.wikimedia.org. */
export function parseCommonsFile(
  body: string,
  pageUrl: string,
): CommonsFile | null {
  const title = decodeURIComponent(
    new URL(pageUrl).pathname.slice("/wiki/".length),
  );
  const href = /class="fullImageLink"[^>]*>\s*<a href="([^"]+)"/.exec(
    body,
  )?.[1];
  const imageUrl = href ? absoluteUrl(href, pageUrl) : null;
  const authorCell =
    /id="fileinfotpl(?:&#95;|_)aut"[^>]*>[\s\S]*?<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/.exec(
      body,
    )?.[1];
  // A {{Creator}} box brings an inline <style> element: its CSS is not part of the name.
  const author = authorCell
    ? textOf(authorCell.replace(/<style\b[\s\S]*?<\/style>/gi, " "))
    : "";
  const found = licences(body);
  if (!imageUrl || new URL(imageUrl).host !== "upload.wikimedia.org")
    return null;
  return {
    title,
    imageUrl,
    author,
    licences: found,
    sizeBytes: sizeBytes(body),
  };
}

/** A category page → its file pages and sub-categories (for `--list`; never downloads anything). */
export function parseCommonsCategory(
  body: string,
  pageUrl: string,
): { files: string[]; categories: string[] } {
  const links = (prefix: string) => [
    ...new Set(
      [
        ...body.matchAll(new RegExp(`href="(/wiki/${prefix}:[^"#?]+)"`, "g")),
      ].map((m) => absoluteUrl(decodeEntities(m[1]!), pageUrl)!),
    ),
  ];
  return {
    files: links("File"),
    categories: links("Category").filter((u) => u !== new URL(pageUrl).href),
  };
}
