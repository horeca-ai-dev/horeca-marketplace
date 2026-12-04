/**
 * Building HTML from strings without forgetting to escape (D13-A1). The invoice prints text that users typed
 * (product names, company names, addresses), so escaping is the default here, not something each line must
 * remember: the `html` tag escapes EVERY interpolated value. The only values that pass through untouched are
 * the results of `html` itself and of `raw()`.
 *
 * `raw()` is for markup WE wrote (the stylesheet). Never pass it text that comes from data.
 */

/** Markup that is already safe to print. Only `html` and `raw()` create it. */
export class SafeHtml {
  constructor(readonly value: string) {}
}

export type HtmlValue = string | number | SafeHtml | readonly SafeHtml[];

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Our own markup, printed as written. */
export function raw(markup: string): SafeHtml {
  return new SafeHtml(markup);
}

function print(value: HtmlValue): string {
  if (value instanceof SafeHtml) return value.value;
  if (typeof value === "string") return escapeHtml(value);
  if (typeof value === "number") return String(value);
  return value.map((part) => part.value).join("");
}

/** html`<td>${name}</td>` — `name` is escaped; nested html`…` parts and lists of them are kept. */
export function html(
  strings: TemplateStringsArray,
  ...values: HtmlValue[]
): SafeHtml {
  let out = strings[0] ?? "";
  values.forEach((value, i) => {
    out += print(value) + (strings[i + 1] ?? "");
  });
  return new SafeHtml(out);
}

/**
 * Text as a CSS string literal for a `content:` value inside <style>. Everything except ASCII letters, digits and
 * the space becomes a six-digit CSS escape (`č` → `\00010d`), so the text can end neither the string nor the
 * <style> element.
 */
export function cssString(text: string): string {
  let out = "";
  for (const char of text) {
    out += /[A-Za-z0-9 ]/.test(char)
      ? char
      : `\\${char.codePointAt(0)!.toString(16).padStart(6, "0")}`;
  }
  return `"${out}"`;
}
