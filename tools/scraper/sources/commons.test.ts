import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  chooseLicence,
  isFilePage,
  needsCredit,
  parseCommonsCategory,
  parseCommonsFile,
  type CommonsLicence,
} from "./commons";

const PAGE = "https://commons.wikimedia.org/wiki/File:Primjer_servirka_01.jpg";
const fixture = readFileSync(
  new URL("../fixtures/commons-file.html.txt", import.meta.url),
  "utf8",
);
const licence = (short: string): CommonsLicence => ({
  short,
  url: null,
  attributionRequired: true,
});

describe("parseCommonsFile", () => {
  it("reads the original on upload.wikimedia.org, the author, every licence and the size", () => {
    const file = parseCommonsFile(fixture, PAGE);
    expect(file).toEqual({
      title: "File:Primjer_servirka_01.jpg",
      imageUrl:
        "https://upload.wikimedia.org/wikipedia/commons/a/ab/Primjer_servirka_01.jpg?utm_source=commons.wikimedia.org&utm_campaign=index&utm_content=original",
      author: "Marko & Ana Primjer",
      licences: [
        { short: "GFDL", url: null, attributionRequired: true },
        {
          short: "CC BY-SA 3.0",
          url: "https://creativecommons.org/licenses/by-sa/3.0/deed.en",
          attributionRequired: true,
        },
        {
          short: "CC BY 2.5",
          url: "https://creativecommons.org/licenses/by/2.5/deed.en",
          attributionRequired: true,
        },
      ],
      sizeBytes: Math.round(1.5 * 1024 * 1024),
    });
  });

  it("leaves the inline style sheet of a creator template out of the author", () => {
    // A {{Creator}} box starts with a <style> element; its CSS is not the author's name.
    const withCreator = fixture.replace(
      '<td> <a href="/wiki/User:Primjer"',
      '<td> <style data-mw-deduplicate="TemplateStyles:r1">.mw-parser-output .commons-creator-table{color:inherit}</style><a href="/wiki/User:Primjer"',
    );
    expect(withCreator).not.toBe(fixture);
    expect(parseCommonsFile(withCreator, PAGE)?.author).toBe(
      "Marko & Ana Primjer",
    );
  });

  it("gives an empty author when the page has none, and nothing without a link to the original", () => {
    const noAuthor = fixture.replace(/id="fileinfotpl&#95;aut"/, 'id="x"');
    expect(parseCommonsFile(noAuthor, PAGE)?.author).toBe("");
    const thumbOnly = fixture.replace(
      "https://upload.wikimedia.org/wikipedia/commons/a/ab/Primjer_servirka_01.jpg?",
      "https://thumb.wikimedia.org/x.jpg?",
    );
    expect(parseCommonsFile(thumbOnly, PAGE)).toBeNull();
    expect(parseCommonsFile("<html></html>", PAGE)).toBeNull();
  });
});

describe("chooseLicence", () => {
  it("prefers no-credit licences, then CC BY, then CC BY-SA, and refuses the rest", () => {
    expect(
      chooseLicence([licence("CC BY-SA 4.0"), licence("CC0")])?.short,
    ).toBe("CC0");
    expect(
      chooseLicence([
        licence("GFDL"),
        licence("CC BY-SA 3.0"),
        licence("CC BY 2.5"),
      ])?.short,
    ).toBe("CC BY 2.5");
    expect(chooseLicence([licence("CC BY-SA 3.0 pl")])?.short).toBe(
      "CC BY-SA 3.0 pl",
    );
    expect(chooseLicence([licence("Public domain")])?.short).toBe(
      "Public domain",
    );
    expect(chooseLicence([licence("GFDL")])).toBeNull();
    expect(chooseLicence([licence("CC BY-NC 4.0")])).toBeNull();
    expect(chooseLicence([licence("CC BY-ND 4.0")])).toBeNull();
    expect(chooseLicence([])).toBeNull();
  });

  it("knows which licences need credit", () => {
    expect(needsCredit(licence("CC0"))).toBe(false);
    expect(needsCredit(licence("Public domain"))).toBe(false);
    expect(needsCredit(licence("CC BY 4.0"))).toBe(true);
  });
});

describe("Commons pages", () => {
  it("recognises file pages only", () => {
    expect(isFilePage(PAGE)).toBe(true);
    expect(
      isFilePage("https://commons.wikimedia.org/wiki/Category:Napkins"),
    ).toBe(false);
    expect(
      isFilePage("https://commons.wikimedia.org/w/index.php?title=File:X.jpg"),
    ).toBe(false);
    expect(isFilePage("https://other.example/wiki/File:X.jpg")).toBe(false);
  });

  it("lists a category page's files and sub-categories, without the page itself", () => {
    const url = "https://commons.wikimedia.org/wiki/Category:Napkins";
    const body =
      '<a href="/wiki/Category:Napkins">x</a><a href="/wiki/Category:Paper_napkins">x</a>' +
      '<a href="/wiki/File:A.jpg">x</a><a href="/wiki/File:A.jpg">x</a><a href="/wiki/Special:Search">x</a>';
    expect(parseCommonsCategory(body, url)).toEqual({
      files: ["https://commons.wikimedia.org/wiki/File:A.jpg"],
      categories: ["https://commons.wikimedia.org/wiki/Category:Paper_napkins"],
    });
  });
});
