/**
 * Dummy product images for the seed (D10-A4): one generated placeholder per leaf category — clearly not a photo, no
 * text, no brand, nothing that looks like a real product. Drawn as a small SVG (a background colour per top-level
 * category, a geometric pattern per leaf) and turned into a PNG by sharp, the library the image job already uses.
 *
 * No text on purpose: sharp renders SVG text with the system's fonts, and the server image is not guaranteed to have
 * any. Shapes look the same everywhere.
 *
 * 1600 × 1200, so the image job writes three genuinely different sizes (320 / 640 / 1280 — it never enlarges). A
 * 64-colour palette PNG of flat shapes stays small (the unit test caps it at 100 KB).
 */
import sharp from "sharp";
import { flattenCategories } from "./catalogue-data";

export const DUMMY_IMAGE_WIDTH = 1600;
export const DUMMY_IMAGE_HEIGHT = 1200;

/** Background and shape colours per top-level category (muted, readable on every theme). */
const PALETTES: Record<string, { bg: string; fg: string; accent: string }> = {
  kitchen_equipment: { bg: "#e7ecef", fg: "#5b6b78", accent: "#c9d3da" },
  refrigeration: { bg: "#e3f0f7", fg: "#3d7ea6", accent: "#bcd9ea" },
  bar: { bg: "#f4ece3", fg: "#8a5a3c", accent: "#e3cdb8" },
  tableware: { bg: "#f2f0ea", fg: "#7a7466", accent: "#dcd7ca" },
  textiles: { bg: "#efe9f3", fg: "#76598c", accent: "#d8cae3" },
  hygiene_cosmetics: { bg: "#e6f2ec", fg: "#3f8466", accent: "#c0dfcf" },
  food: { bg: "#f7ebe3", fg: "#b0553a", accent: "#ecc9b6" },
  drinks: { bg: "#f6e9ee", fg: "#8c3554", accent: "#e6c3d0" },
  furniture: { bg: "#efeadd", fg: "#7a6234", accent: "#d9cfb4" },
  electronics: { bg: "#e4e8f3", fg: "#3f4f8c", accent: "#c3cbe6" },
};
const FALLBACK = { bg: "#eeeeee", fg: "#666666", accent: "#d4d4d4" };

type Colours = (typeof PALETTES)[string];

const W = DUMMY_IMAGE_WIDTH;
const H = DUMMY_IMAGE_HEIGHT;
const CX = W / 2;
const CY = H / 2;

/** Five abstract patterns; the n-th leaf of a top-level category gets the n-th. */
const PATTERNS: ((c: Colours) => string)[] = [
  // concentric circles
  (c) =>
    [420, 320, 220, 120]
      .map(
        (r, i) =>
          `<circle cx="${CX}" cy="${CY}" r="${r}" fill="${i % 2 ? c.accent : c.fg}"/>`,
      )
      .join(""),
  // diagonal stripes in a rounded square
  (c) =>
    `<clipPath id="s"><rect x="${CX - 380}" y="${CY - 380}" width="760" height="760" rx="80"/></clipPath>` +
    `<rect x="${CX - 380}" y="${CY - 380}" width="760" height="760" rx="80" fill="${c.accent}"/>` +
    `<g clip-path="url(#s)">${Array.from(
      { length: 12 },
      (_, i) =>
        `<rect x="${CX - 1000 + i * 160}" y="${CY - 600}" width="70" height="1200" fill="${c.fg}" transform="rotate(35 ${CX} ${CY})"/>`,
    ).join("")}</g>`,
  // grid of dots
  (c) =>
    Array.from({ length: 25 }, (_, i) => {
      const x = CX - 400 + (i % 5) * 200;
      const y = CY - 400 + Math.floor(i / 5) * 200;
      return `<circle cx="${x}" cy="${y}" r="${i % 2 ? 60 : 80}" fill="${i % 2 ? c.accent : c.fg}"/>`;
    }).join(""),
  // stacked bars
  (c) =>
    [0, 1, 2, 3]
      .map(
        (i) =>
          `<rect x="${CX - 450 + i * 60}" y="${CY - 330 + i * 180}" width="${900 - i * 120}" height="120" rx="60" fill="${i % 2 ? c.accent : c.fg}"/>`,
      )
      .join(""),
  // triangles
  (c) =>
    `<polygon points="${CX - 450},${CY + 330} ${CX},${CY - 400} ${CX + 450},${CY + 330}" fill="${c.fg}"/>` +
    `<polygon points="${CX - 220},${CY + 330} ${CX},${CY - 40} ${CX + 220},${CY + 330}" fill="${c.accent}"/>`,
];

/** The SVG of one leaf category's placeholder. Exported for the unit test. */
export function dummyImageSvg(path: string): string {
  const top = path.split(".")[0]!;
  const colours = PALETTES[top] ?? FALLBACK;
  const siblings = flattenCategories().filter(
    (c) => c.isLeaf && c.path.split(".")[0] === top,
  );
  const index = Math.max(
    0,
    siblings.findIndex((c) => c.path === path),
  );
  const pattern = PATTERNS[index % PATTERNS.length]!(colours);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<rect width="${W}" height="${H}" fill="${colours.bg}"/>${pattern}</svg>`
  );
}

/** The PNG bytes of one leaf category's placeholder. */
export async function dummyImagePng(path: string): Promise<Buffer> {
  return sharp(Buffer.from(dummyImageSvg(path)))
    .png({ palette: true, colours: 64, compressionLevel: 9 })
    .toBuffer();
}
