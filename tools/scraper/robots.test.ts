import { describe, expect, it } from "vitest";
import { parseRobots } from "./robots";

const TOKEN = "horeca-student-scraper";

// The shape of source 1's file: a managed `*` group, then a SECOND `*` group whose first line is a Sitemap.
const TWO_STAR_GROUPS = `
# managed content
User-agent: *
Content-Signal: search=yes,ai-train=no
Allow: /

User-agent: Amazonbot
Disallow: /

User-agent: *
Sitemap: https://shop.example/sitemap.xml
Disallow: /admin/
Disallow: /modules/
Allow: /modules/catalog/javascript/
Disallow: /*?mod=catalog&op=thm_search
Disallow: /*.pdf$
`;

describe("parseRobots", () => {
  it("merges groups of the same agent and ignores Sitemap inside a group", () => {
    const robots = parseRobots(TWO_STAR_GROUPS, TOKEN);
    expect(robots.isAllowed("/mali-kucni-aparati/blenderi")).toBe(true);
    expect(robots.isAllowed("/admin/users")).toBe(false);
  });

  it("lets the longest matching pattern win", () => {
    const robots = parseRobots(TWO_STAR_GROUPS, TOKEN);
    expect(robots.isAllowed("/modules/x.js")).toBe(false);
    expect(robots.isAllowed("/modules/catalog/javascript/a.js")).toBe(true);
  });

  it("supports * and $ in patterns", () => {
    const robots = parseRobots(TWO_STAR_GROUPS, TOKEN);
    expect(robots.isAllowed("/index.php?mod=catalog&op=thm_search&q=a")).toBe(
      false,
    );
    expect(robots.isAllowed("/index.php?mod=catalog&op=browse")).toBe(true);
    expect(robots.isAllowed("/docs/price-list.pdf")).toBe(false);
    expect(robots.isAllowed("/docs/price-list.pdf.html")).toBe(true);
  });

  it("uses our own group instead of * when there is one", () => {
    const robots = parseRobots(
      `User-agent: *\nAllow: /\n\nUser-agent: Horeca-Student-Scraper\nDisallow: /`,
      TOKEN,
    );
    expect(robots.isAllowed("/anything")).toBe(false);
  });

  it("applies one rule block to several agents listed together", () => {
    const robots = parseRobots(
      `User-agent: otherbot\nUser-agent: ${TOKEN}\nDisallow: /private`,
      TOKEN,
    );
    expect(robots.isAllowed("/private/a")).toBe(false);
    expect(robots.isAllowed("/public")).toBe(true);
  });

  it("prefers Allow when an Allow and a Disallow are equally long", () => {
    const robots = parseRobots(
      `User-agent: *\nDisallow: /page\nAllow: /page`,
      TOKEN,
    );
    expect(robots.isAllowed("/page")).toBe(true);
  });

  it("allows everything for an empty file, an empty Disallow or a file with no group for us", () => {
    expect(parseRobots("", TOKEN).isAllowed("/a")).toBe(true);
    expect(parseRobots("User-agent: *\nDisallow:", TOKEN).isAllowed("/a")).toBe(
      true,
    );
    expect(
      parseRobots("User-agent: otherbot\nDisallow: /", TOKEN).isAllowed("/a"),
    ).toBe(true);
  });

  it("reads Crawl-delay and ignores comments and CRLF line ends", () => {
    const robots = parseRobots(
      "User-agent: * # everyone\r\nCrawl-delay: 10\r\nDisallow: /x # no\r\n",
      TOKEN,
    );
    expect(robots.crawlDelaySeconds).toBe(10);
    expect(robots.isAllowed("/x")).toBe(false);
  });
});
