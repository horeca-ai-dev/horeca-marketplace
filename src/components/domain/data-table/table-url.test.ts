import { describe, expect, it, vi } from "vitest";
import {
  TABLE_LINK,
  closeHref,
  filterHref,
  navigateTable,
  openHref,
  pageHref,
  pageRange,
  readSort,
  sortHref,
} from "./table-url";

const PATH = "/dobavljac/proizvodi";

describe("readSort", () => {
  it("is null without a sort", () => {
    expect(readSort("q=kafa")).toBeNull();
  });
  it("defaults to ascending and only accepts desc as the other direction", () => {
    expect(readSort("sort=name")).toEqual({ key: "name", dir: "asc" });
    expect(readSort("sort=name&dir=desc")).toEqual({
      key: "name",
      dir: "desc",
    });
    expect(readSort("sort=name&dir=DROP")).toEqual({ key: "name", dir: "asc" });
  });
});

describe("sortHref", () => {
  it("sorts a new column ascending and keeps the filters", () => {
    expect(sortHref(PATH, "q=kafa&status=active", "price")).toBe(
      `${PATH}?q=kafa&status=active&sort=price&dir=asc`,
    );
  });
  it("toggles the same column asc → desc → asc", () => {
    expect(sortHref(PATH, "sort=price&dir=asc", "price")).toBe(
      `${PATH}?sort=price&dir=desc`,
    );
    expect(sortHref(PATH, "sort=price&dir=desc", "price")).toBe(
      `${PATH}?sort=price&dir=asc`,
    );
  });
  it("goes back to page 1 and closes the open row", () => {
    expect(sortHref(PATH, "page=3&open=abc", "name")).toBe(
      `${PATH}?sort=name&dir=asc`,
    );
  });
});

describe("pageHref", () => {
  it("keeps sort and filters, drops page for page 1", () => {
    expect(pageHref(PATH, "q=kafa&sort=name&dir=asc&page=2", 1)).toBe(
      `${PATH}?q=kafa&sort=name&dir=asc`,
    );
    expect(pageHref(PATH, "q=kafa", 3)).toBe(`${PATH}?q=kafa&page=3`);
  });
  it("closes the open row (it may not be on the new page)", () => {
    expect(pageHref(PATH, "open=abc", 2)).toBe(`${PATH}?page=2`);
  });
});

describe("openHref / closeHref", () => {
  it("opens a row and keeps everything else", () => {
    expect(openHref(PATH, "page=2&sort=name&dir=asc", "r 1")).toBe(
      `${PATH}?page=2&sort=name&dir=asc&open=r+1`,
    );
  });
  it("closes it again, back to the bare path when nothing is left", () => {
    expect(closeHref(PATH, "page=2&open=abc")).toBe(`${PATH}?page=2`);
    expect(closeHref(PATH, "open=abc")).toBe(PATH);
  });
});

describe("filterHref", () => {
  it("sets and removes filters, goes back to page 1, closes the panel, keeps the sort", () => {
    expect(
      filterHref(
        PATH,
        "q=kafa&status=draft&sort=name&dir=desc&page=3&open=p1",
        {
          status: "active",
          q: "",
          category: "c1",
        },
      ),
    ).toBe(`${PATH}?status=active&sort=name&dir=desc&category=c1`);
  });
  it("removing the last parameter leaves the bare path", () => {
    expect(filterHref(PATH, "q=kafa", { q: "" })).toBe(PATH);
  });
});

describe("history: table URL changes replace, never push", () => {
  it("TABLE_LINK makes a <Link> replace the entry and keep the scroll position", () => {
    expect(TABLE_LINK).toEqual({ replace: true, scroll: false });
  });
  it("navigateTable calls router.replace with the href, and never push", () => {
    const router = { replace: vi.fn(), push: vi.fn() };
    navigateTable(router, `${PATH}?status=active`);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith(
      `${PATH}?status=active`,
      { scroll: false },
    );
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe("pageRange", () => {
  it("first, middle and last page", () => {
    expect(pageRange(1, 25, 61)).toEqual({
      from: 1,
      to: 25,
      total: 61,
      pageCount: 3,
    });
    expect(pageRange(2, 25, 61)).toMatchObject({ from: 26, to: 50 });
    expect(pageRange(3, 25, 61)).toMatchObject({ from: 51, to: 61 });
  });
  it("one short page, and none at all", () => {
    expect(pageRange(1, 25, 24)).toEqual({
      from: 1,
      to: 24,
      total: 24,
      pageCount: 1,
    });
    expect(pageRange(1, 25, 0)).toEqual({
      from: 0,
      to: 0,
      total: 0,
      pageCount: 1,
    });
  });
  it("a page past the end never shows a from after the total", () => {
    expect(pageRange(9, 25, 30)).toMatchObject({ from: 30, to: 30 });
  });
});
