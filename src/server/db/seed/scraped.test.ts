/** The scraped-file loader (D13-A3) on a temporary directory with FICTIONAL data — never .seed-private/. */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadScrapedFiles } from "./scraped";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "horeca-scraped-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const fileOf = (source: string) =>
  JSON.stringify({
    source,
    scrapedAt: "2026-12-03T17:00:00.000Z",
    skipped: [],
    products: [
      {
        source,
        sourceId: "1",
        name: "Primjer",
        brand: null,
        url: "https://example.invalid/1",
        imageUrl: null,
        grossPriceCents: 121,
        currency: "EUR",
        listingUrl: "https://example.invalid/",
        categoryHint: "bar.coffee_machines",
      },
    ],
  });

describe("loadScrapedFiles", () => {
  it("reads every .json file, in name order, and ignores other files", async () => {
    await writeFile(path.join(dir, "b.json"), fileOf("b"));
    await writeFile(path.join(dir, "a.json"), fileOf("a"));
    await writeFile(path.join(dir, "notes.txt"), "not data");
    const files = await loadScrapedFiles(dir);
    expect(files.map((f) => f.source)).toEqual(["a", "b"]);
  });

  it("fails on a directory that does not exist (a typo in SEED_SCRAPED_DIR)", async () => {
    await expect(loadScrapedFiles(path.join(dir, "nope"))).rejects.toThrow(
      /cannot be read/,
    );
  });

  it("fails on a directory without .json files", async () => {
    await expect(loadScrapedFiles(dir)).rejects.toThrow(/no \.json files/);
  });

  it("fails on broken JSON or another format, naming the file", async () => {
    await writeFile(path.join(dir, "a.json"), "{");
    await expect(loadScrapedFiles(dir)).rejects.toThrow(/a\.json/);
    await writeFile(path.join(dir, "a.json"), JSON.stringify({ items: [] }));
    await expect(loadScrapedFiles(dir)).rejects.toThrow(/a\.json/);
  });
});
