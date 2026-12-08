/**
 * Starting stock of the demo suppliers (D6-A3) — the ONE list of demo SKUs and their quantities.
 *
 * Two readers:
 *   - `mock-services` (src/mock-services.ts) loads it into memory on start: it plays the suppliers' own
 *     stock systems and never reads our database (decision 012 §7–§8);
 *   - the generated product seed (D8-A3, product-data.ts + products.ts) creates one product per SKU listed
 *     here — a unit test keeps the two lists identical — so the catalogue and the mock agree.
 *
 * Pure data: this file (like demo-data.ts) must not import the database client — it is bundled into
 * the mock-services entry.
 *
 * Keys are DEMO_ORGS keys (demo-data.ts). A product that is not listed here (created by hand or by a
 * CSV import) still gets an answer from the mock: its default quantity (MOCK_DEFAULT_STOCK).
 */
import { DEMO_ORGS, demoOrgSlug } from "./demo-data";

export type StockSeedLine = {
  sku: string;
  /** Units available when mock-services starts. 0 = out of stock from the start (one per supplier). */
  startingQty: number;
};

export const DEMO_STOCK: Record<string, StockSeedLine[]> = {
  // Gastro Oprema — kitchen, refrigeration and bar equipment: few pieces of expensive items.
  "supplier-a": [
    { sku: "GO-1001", startingQty: 4 },
    { sku: "GO-1002", startingQty: 2 },
    { sku: "GO-1003", startingQty: 12 },
    { sku: "GO-1004", startingQty: 25 },
    { sku: "GO-1005", startingQty: 8 },
    { sku: "GO-1006", startingQty: 0 },
    { sku: "GO-1007", startingQty: 3 },
    { sku: "GO-1008", startingQty: 6 },
    { sku: "GO-1009", startingQty: 5 },
    { sku: "GO-1010", startingQty: 18 },
    { sku: "GO-1011", startingQty: 14 },
    { sku: "GO-1012", startingQty: 6 },
    { sku: "GO-1013", startingQty: 5 },
    { sku: "GO-1014", startingQty: 7 },
    { sku: "GO-1015", startingQty: 4 },
    { sku: "GO-1016", startingQty: 3 },
    { sku: "GO-1017", startingQty: 2 },
    { sku: "GO-1018", startingQty: 5 },
    { sku: "GO-1019", startingQty: 3 },
    { sku: "GO-1020", startingQty: 9 },
    { sku: "GO-1021", startingQty: 20 },
    { sku: "GO-1022", startingQty: 15 },
    { sku: "GO-1023", startingQty: 6 },
    { sku: "GO-1024", startingQty: 4 },
  ],
  // Stolni Servis — tableware and dishwasher detergents: large quantities.
  "supplier-b": [
    { sku: "SS-2001", startingQty: 480 },
    { sku: "SS-2002", startingQty: 360 },
    { sku: "SS-2003", startingQty: 1200 },
    { sku: "SS-2004", startingQty: 96 },
    { sku: "SS-2005", startingQty: 3 },
    { sku: "SS-2006", startingQty: 0 },
    { sku: "SS-2007", startingQty: 240 },
    { sku: "SS-2008", startingQty: 300 },
    { sku: "SS-2009", startingQty: 120 },
    { sku: "SS-2010", startingQty: 60 },
    { sku: "SS-2011", startingQty: 180 },
    { sku: "SS-2012", startingQty: 144 },
    { sku: "SS-2013", startingQty: 72 },
    { sku: "SS-2014", startingQty: 600 },
    { sku: "SS-2015", startingQty: 600 },
    { sku: "SS-2016", startingQty: 540 },
    { sku: "SS-2017", startingQty: 400 },
    { sku: "SS-2018", startingQty: 85 },
    { sku: "SS-2019", startingQty: 64 },
    { sku: "SS-2020", startingQty: 48 },
  ],
  // Hotel Tekstil — textiles and hotel amenities.
  "supplier-c": [
    { sku: "HT-3001", startingQty: 150 },
    { sku: "HT-3002", startingQty: 200 },
    { sku: "HT-3003", startingQty: 60 },
    { sku: "HT-3004", startingQty: 40 },
    { sku: "HT-3005", startingQty: 5 },
    { sku: "HT-3006", startingQty: 0 },
    { sku: "HT-3007", startingQty: 90 },
    { sku: "HT-3008", startingQty: 70 },
    { sku: "HT-3009", startingQty: 320 },
    { sku: "HT-3010", startingQty: 25 },
    { sku: "HT-3011", startingQty: 260 },
    { sku: "HT-3012", startingQty: 45 },
    { sku: "HT-3013", startingQty: 45 },
    { sku: "HT-3014", startingQty: 80 },
    { sku: "HT-3015", startingQty: 30 },
    { sku: "HT-3016", startingQty: 55 },
    { sku: "HT-3017", startingQty: 900 },
    { sku: "HT-3018", startingQty: 850 },
    { sku: "HT-3019", startingQty: 1200 },
    { sku: "HT-3020", startingQty: 400 },
  ],
  // Dobra Trpeza — food: kilograms and packs, restocked often.
  "supplier-d": [
    { sku: "DT-5001", startingQty: 80 },
    { sku: "DT-5002", startingQty: 120 },
    { sku: "DT-5003", startingQty: 200 },
    { sku: "DT-5004", startingQty: 300 },
    { sku: "DT-5005", startingQty: 40 },
    { sku: "DT-5006", startingQty: 150 },
    { sku: "DT-5007", startingQty: 90 },
    { sku: "DT-5008", startingQty: 30 },
    { sku: "DT-5009", startingQty: 110 },
    { sku: "DT-5010", startingQty: 140 },
    { sku: "DT-5011", startingQty: 250 },
    { sku: "DT-5012", startingQty: 0 },
  ],
  // Zlatna Kap — drinks: crates, bottles and packs.
  "supplier-e": [
    { sku: "ZK-6001", startingQty: 160 },
    { sku: "ZK-6002", startingQty: 140 },
    { sku: "ZK-6003", startingQty: 600 },
    { sku: "ZK-6004", startingQty: 60 },
    { sku: "ZK-6005", startingQty: 85 },
    { sku: "ZK-6006", startingQty: 120 },
    { sku: "ZK-6007", startingQty: 240 },
    { sku: "ZK-6008", startingQty: 180 },
    { sku: "ZK-6009", startingQty: 24 },
    { sku: "ZK-6010", startingQty: 70 },
    { sku: "ZK-6011", startingQty: 0 },
  ],
  // Bukov Gaj — furniture: single pieces.
  "supplier-f": [
    { sku: "BG-7001", startingQty: 40 },
    { sku: "BG-7002", startingQty: 26 },
    { sku: "BG-7003", startingQty: 12 },
    { sku: "BG-7004", startingQty: 120 },
    { sku: "BG-7005", startingQty: 64 },
    { sku: "BG-7006", startingQty: 8 },
    { sku: "BG-7007", startingQty: 48 },
    { sku: "BG-7008", startingQty: 0 },
    { sku: "BG-7009", startingQty: 300 },
    { sku: "BG-7010", startingQty: 36 },
    { sku: "BG-7011", startingQty: 54 },
  ],
  // Digitalni Žal — electronics: single devices.
  "supplier-g": [
    { sku: "DZ-8001", startingQty: 18 },
    { sku: "DZ-8002", startingQty: 45 },
    { sku: "DZ-8003", startingQty: 60 },
    { sku: "DZ-8004", startingQty: 10 },
    { sku: "DZ-8005", startingQty: 32 },
    { sku: "DZ-8006", startingQty: 20 },
    { sku: "DZ-8007", startingQty: 6 },
    { sku: "DZ-8008", startingQty: 0 },
    { sku: "DZ-8009", startingQty: 80 },
    { sku: "DZ-8010", startingQty: 400 },
    { sku: "DZ-8011", startingQty: 55 },
  ],
  // Multi Trade — a small mixed range (the same leaf categories as the others: two suppliers per leaf).
  "multi-supplier": [
    { sku: "MT-4001", startingQty: 30 },
    { sku: "MT-4002", startingQty: 10 },
    { sku: "MT-4003", startingQty: 150 },
    { sku: "MT-4004", startingQty: 75 },
    { sku: "MT-4005", startingQty: 20 },
    { sku: "MT-4006", startingQty: 0 },
  ],
};

/**
 * The stock keyed the way the supplier stock API addresses a supplier: by its EXTERNAL CODE, which is
 * the organization slug (`demo-supplier-a`). Organization ids are random per database, so they cannot
 * be known to an external system; the slug is the same in every environment.
 */
export function demoStockByExternalCode(): Record<string, StockSeedLine[]> {
  const out: Record<string, StockSeedLine[]> = {};
  for (const org of DEMO_ORGS) {
    if (org.type !== "supplier") continue;
    out[demoOrgSlug(org.key)] = DEMO_STOCK[org.key] ?? [];
  }
  return out;
}
