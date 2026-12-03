/**
 * The seed's dummy images (D10-A4): one valid, small, 1600 × 1200 PNG per leaf category that the upload's magic-byte
 * check accepts — the same every time, and different for every leaf.
 */
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { sniffImageType } from "@/server/storage/image-type";
import { flattenCategories } from "./catalogue-data";
import {
  DUMMY_IMAGE_HEIGHT,
  DUMMY_IMAGE_WIDTH,
  dummyImagePng,
  dummyImageSvg,
} from "./dummy-images";
import { DEMO_PRODUCTS } from "./product-data";

const leaves = flattenCategories()
  .filter((c) => c.isLeaf)
  .map((c) => c.path);

describe("dummy product images", () => {
  it.each(leaves)(
    "%s: a PNG of 1600 × 1200 under 100 KB, accepted by the upload check",
    async (path) => {
      const png = await dummyImagePng(path);
      expect(sniffImageType(png)).toBe("image/png");
      expect(png.length).toBeLessThan(100 * 1024);
      const meta = await sharp(png).metadata();
      expect([meta.width, meta.height]).toEqual([
        DUMMY_IMAGE_WIDTH,
        DUMMY_IMAGE_HEIGHT,
      ]);
    },
  );

  it("are the same bytes on every run (a re-seed would not notice a difference)", async () => {
    const path = leaves[0]!;
    expect((await dummyImagePng(path)).equals(await dummyImagePng(path))).toBe(
      true,
    );
  });

  it("differ for every leaf category that has seed products", () => {
    const used = [
      ...new Set(
        Object.values(DEMO_PRODUCTS)
          .flat()
          .map((p) => p.category),
      ),
    ];
    const svgs = used.map(dummyImageSvg);
    expect(new Set(svgs).size).toBe(used.length);
  });

  it("hold no text (no fonts needed in the server image)", () => {
    for (const path of leaves) expect(dummyImageSvg(path)).not.toMatch(/<text/);
  });
});
