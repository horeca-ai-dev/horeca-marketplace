/**
 * The look of a text link in the page flow (DESIGN.md → Components, "Text link"; D16-A2) — one definition
 * instead of a class string per screen.
 *
 *   TEXT_LINK        green and underlined: a link that is an action or a way on ("Zaboravili ste lozinku?",
 *                    "Upravljajte lokacijama", the pro-forma download)
 *   TEXT_LINK_QUIET  the text's own colour, underlined: a name that is also a link, next to other text of the
 *                    same weight (a cart line's product, a breadcrumb step, a ledger reference)
 *
 * Both are ALWAYS underlined — a touch screen has no hover, so a link must look like one at rest — and at
 * least 44 px high on touch devices (accessibility checklist: touch targets). `inline-flex` is what lets an
 * inline link have a minimum height; the font size comes from the text around it.
 *
 * Not for a table row's title link (the whole row is the target — DataTable) or anything that looks like a
 * button (Button with `asChild`).
 */
const BASE =
  "inline-flex min-h-6 items-center rounded-md underline underline-offset-4 pointer-coarse:min-h-11";

export const TEXT_LINK = `${BASE} text-primary`;
export const TEXT_LINK_QUIET = BASE;
