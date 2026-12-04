import { describe, expect, it } from "vitest";
import { cssString, escapeHtml, html, raw } from "./html";

describe("html`…` escapes what is interpolated", () => {
  it("escapes the five characters that can change the markup", () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;",
    );
  });

  it("escapes strings, prints numbers, keeps nested parts and lists of parts", () => {
    const cells = ["<b>", "č & ć"].map((text) => html`<i>${text}</i>`);
    const row = html`<span data-n="${3}">${cells}</span>`;
    expect(html`<b>${row}</b>`.value).toBe(
      '<b><span data-n="3"><i>&lt;b&gt;</i><i>č &amp; ć</i></span></b>',
    );
  });

  it("a value cannot leave the attribute it is printed in", () => {
    expect(html`<p title="${'" onload="x'}"></p>`.value).toBe(
      '<p title="&quot; onload=&quot;x"></p>',
    );
  });

  it("raw() prints our own markup as written", () => {
    expect(html`<p>${raw("<b>a > b</b>")}</p>`.value).toBe(
      "<p><b>a > b</b></p>",
    );
  });
});

describe("cssString", () => {
  it("keeps letters, digits and spaces", () => {
    expect(cssString("Strana 1 od 3")).toBe('"Strana 1 od 3"');
  });

  it("escapes everything else, so the text ends neither the string nor <style>", () => {
    const out = cssString(`PF-1"; } </style><script>č`);
    expect(out).toBe(
      '"PF\\00002d1\\000022\\00003b \\00007d \\00003c\\00002fstyle\\00003e\\00003cscript\\00003e\\00010d"',
    );
    expect(out.slice(1, -1)).not.toMatch(/["<>;}]/);
  });
});
