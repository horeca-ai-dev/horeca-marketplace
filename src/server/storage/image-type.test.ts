import { describe, expect, it } from "vitest";
import { sniffImageType } from "./image-type";

const bytes = (...values: number[]) => Uint8Array.from(values);
/** "RIFF", a 4-byte length, "WEBP", then a little padding. */
const webp = (fourcc = "WEBP") =>
  Uint8Array.from([
    ...Buffer.from("RIFF"),
    0x24,
    0x00,
    0x00,
    0x00,
    ...Buffer.from(fourcc),
    0x56,
    0x50,
    0x38,
    0x20,
  ]);

describe("sniffImageType", () => {
  it("recognises JPEG, PNG and WebP by their first bytes", () => {
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00))).toBe(
      "image/jpeg",
    );
    expect(
      sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)),
    ).toBe("image/png");
    expect(sniffImageType(webp())).toBe("image/webp");
  });

  it("refuses everything else, however it is named", () => {
    expect(sniffImageType(Buffer.from("<html>not an image</html>"))).toBeNull();
    expect(sniffImageType(Buffer.from("GIF89a......"))).toBeNull();
    expect(sniffImageType(Buffer.from("%PDF-1.7"))).toBeNull();
    // a WAV file is RIFF too, but not "WEBP" at offset 8
    expect(sniffImageType(webp("WAVE"))).toBeNull();
  });

  it("refuses a file too short to hold a signature, and an empty one", () => {
    expect(sniffImageType(bytes(0xff, 0xd8))).toBeNull(); // JPEG needs 3 bytes
    expect(sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47))).toBeNull(); // half a PNG signature
    expect(sniffImageType(Uint8Array.from(webp()).slice(0, 11))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
});
