import { describe, expect, it } from "vitest";
import messages from "../../../messages/sr-Latn-ME.json";
import {
  addProductImageSchema,
  MAX_IMAGE_ALT_LENGTH,
  MAX_IMAGE_BYTES,
} from "@/lib/schemas/product-image";
import { precheckImage, uploadAltText, uploadFailureKey } from "./image-upload";

describe("precheckImage", () => {
  it.each(["image/jpeg", "image/png", "image/webp"])("accepts %s", (type) => {
    expect(precheckImage({ type, size: 1024 })).toBeNull();
  });

  it("accepts exactly 5 MB and refuses one byte more", () => {
    expect(
      precheckImage({ type: "image/jpeg", size: MAX_IMAGE_BYTES }),
    ).toBeNull();
    expect(
      precheckImage({ type: "image/jpeg", size: MAX_IMAGE_BYTES + 1 }),
    ).toBe("products.images.errors.size");
  });

  it.each(["application/pdf", "image/gif", "image/svg+xml", "text/plain", ""])(
    "refuses %j",
    (type) => {
      expect(precheckImage({ type, size: 1024 })).toBe(
        "products.images.errors.type",
      );
    },
  );

  it("refuses an empty file", () => {
    expect(precheckImage({ type: "image/png", size: 0 })).toBe(
      "products.images.errors.type",
    );
  });
});

describe("uploadAltText", () => {
  it("is the product's name, trimmed", () => {
    expect(uploadAltText("  Frižider 100 l ")).toBe("Frižider 100 l");
  });

  it("never exceeds what the server's schema accepts", () => {
    const alt = uploadAltText(`${"x".repeat(MAX_IMAGE_ALT_LENGTH - 1)} yyy`);
    expect(alt.length).toBeLessThanOrEqual(MAX_IMAGE_ALT_LENGTH);
    expect(alt).toBe(alt.trim());
    expect(addProductImageSchema.shape.alt.safeParse(alt).success).toBe(true);
  });
});

describe("uploadFailureKey", () => {
  it.each([
    [0, null, "products.images.errors.network"],
    [401, null, "unauthenticated"],
    [403, null, "products.images.errors.forbidden"],
    [404, null, "products.images.errors.notFound"],
    [409, { code: "CONFLICT" }, "products.images.errors.conflict"],
    [
      409,
      { code: "CONFLICT", reason: "SUPPLIER_SUSPENDED" },
      "errors.conflict.reason.SUPPLIER_SUSPENDED",
    ],
    [413, null, "products.images.errors.size"],
    [415, null, "products.images.errors.type"],
    [422, null, "products.images.errors.generic"],
    [500, "<html>", "products.images.errors.generic"],
  ])("%i %j → %s", (status, body, key) => {
    expect(uploadFailureKey(status, body)).toBe(key);
  });

  it("has a Montenegrin text for every key", () => {
    const errors: Record<string, string> = messages.products.images.errors;
    for (const name of [
      "type",
      "size",
      "limit",
      "notFound",
      "forbidden",
      "conflict",
      "network",
      "generic",
    ]) {
      expect(errors[name], name).toEqual(expect.any(String));
    }
    expect(messages.errors.conflict.reason.SUPPLIER_SUSPENDED).toEqual(
      expect.any(String),
    );
  });
});
