/**
 * Reads the scraper's output for the seed (D13-A3): every `*.json` in SEED_SCRAPED_DIR, checked against the scraper's
 * output format. The mapping itself is pure (scraped-data.ts).
 *
 * Only called when SEED_SCRAPED_DIR is SET — then a missing directory, an empty one or a malformed file ends the seed
 * with an error before anything is created, so a typo in the path never quietly gives a seed without the scraped
 * products. Unset, the seed never looks for the directory (tests and CI never depend on .seed-private/).
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { scrapedFileSchema, type ScrapedFile } from "./scraped-data";

export async function loadScrapedFiles(dir: string): Promise<ScrapedFile[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    throw new Error(`SEED_SCRAPED_DIR ${dir} cannot be read`, {
      cause: error,
    });
  }
  const files = names.filter((n) => n.endsWith(".json")).sort();
  if (files.length === 0)
    throw new Error(`SEED_SCRAPED_DIR ${dir} has no .json files`);

  const out: ScrapedFile[] = [];
  for (const name of files) {
    let json: unknown;
    try {
      json = JSON.parse(await readFile(path.join(dir, name), "utf8"));
    } catch (error) {
      throw new Error(`${name} in SEED_SCRAPED_DIR is not readable JSON`, {
        cause: error,
      });
    }
    const parsed = scrapedFileSchema.safeParse(json);
    if (!parsed.success)
      throw new Error(`${name} is not the scraper's output format`, {
        cause: parsed.error,
      });
    out.push(parsed.data);
  }
  return out;
}
