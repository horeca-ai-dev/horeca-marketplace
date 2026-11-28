import { describe, expect, it } from "vitest";
import { IMAGE_WIDTHS } from "@/server/storage/keys";
import { productImageSrc, productImageSrcSet } from "./image-url";

const ID = "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e6f";

describe("product image URLs", () => {
  it("point at the media route, one file per width", () => {
    expect(productImageSrc(ID, 320)).toBe(`/media/products/${ID}/320.webp`);
  });

  it("srcset lists exactly the sizes the image job writes, smallest first, with their widths", () => {
    expect(productImageSrcSet(ID)).toBe(
      `/media/products/${ID}/320.webp 320w, ` +
        `/media/products/${ID}/640.webp 640w, ` +
        `/media/products/${ID}/1280.webp 1280w`,
    );
    expect(productImageSrcSet(ID).split(", ")).toHaveLength(
      IMAGE_WIDTHS.length,
    );
  });

  it("never lets an id change the path", () => {
    expect(productImageSrc("../../api/health?x=", 320)).toBe(
      "/media/products/..%2F..%2Fapi%2Fhealth%3Fx%3D/320.webp",
    );
  });
});
