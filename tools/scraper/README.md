# Scraper (D11-A3, decision 012 §9)

A standalone tool that reads **listing pages** of two Montenegrin web shops and writes about 40 products
per shop into `.seed-private/scraped/` — raw material for the demo seed (D13-A3 maps it onto our
categories and attributes). It imports nothing from `src/`, is not in the Docker build context
(`.dockerignore`: `tools/`) and never runs in CI or on the server.

## Run

From the repository root:

```
pnpm exec tsx tools/scraper/cli.ts --contact you@example.com
```

| Option | Default | |
|---|---|---|
| `--contact` | — (required) | E-mail or https URL sent in the User-Agent, so the shop can reach us. Given per run, never committed. |
| `--source` | both | `tehnomax` or `kips` |
| `--limit` | `40` | Products per source (1–60), split evenly over the source's listings |
| `--delay-ms` | `3000` | Time between request starts; can be raised, not lowered |
| `--out` | `.seed-private/scraped` | Output directory (keep it git-ignored) |

A full run sends about 10–14 requests (2 × robots.txt, 4 listings per source, a second page where a
listing has fewer products than its share) and takes under a minute.

## Rules the tool follows

- **robots.txt first.** `client.ts` is the only file that makes requests. It reads a host's
  `robots.txt` before anything else and checks every URL against it (our own group, else `*`; longest
  match wins). A disallowed URL is logged and **not requested**. If `robots.txt` cannot be read (network
  error, 5xx, redirect to another host), nothing on that host is requested.
- **Rate limit.** One request at a time, at least **3 s** between request starts per host — or the
  site's `Crawl-delay`, if that is longer. No retries.
- **Honest User-Agent:**
  `horeca-student-scraper/0.1 (student project, one-off catalogue sample; contact: <--contact>)`.
- **Catalogue data only:** name, brand, product URL, image URL, retail price. No detail pages, no
  reviews, no accounts, nothing about people.
- **Images are intentionally not downloaded** (only their URLs are recorded): showing a shop's product
  photos on a public demo is a content decision for D13-A3, and production keeps the dummy images.
- Redirects on pages are not followed; "next page" links are followed only on the listing's own host,
  at most 3 pages per listing.

## Sources

| Source | Pages | How products are read |
|---|---|---|
| `tehnomax` (`www.tehnomax.me`) | blenders, espresso machines, ice makers, freezers | HTML: one `product-wrap-grid` block per product |
| `kips` (`kips.me`) | plates, glasses, cutlery, freezers | JSON embedded in the page (`<script data-page="app">`) |

Both `robots.txt` files allowed these paths on 03.12.2026. The listing URLs and their category hints
live in `sources/*.ts`. The four `kips` URLs follow the site's `/kategorija/{id}/{slug}` pattern with
ids from its menu, but were not requested during development: if one is wrong, the run logs
`skip … HTTP 404` and the URL needs correcting in `sources/kips.ts`.

## Output

`.seed-private/scraped/<source>.json`:

```json
{
  "source": "kips",
  "scrapedAt": "2026-12-03T17:00:00.000Z",
  "skipped": [{ "url": "https://…", "reason": "disallowed by robots.txt" }],
  "products": [
    {
      "source": "kips",
      "sourceId": "50001",
      "name": "…",
      "brand": "…",
      "url": "https://kips.me/proizvod/50001/…",
      "imageUrl": "https://kips.me/media/…webp",
      "grossPriceCents": 349,
      "currency": "EUR",
      "listingUrl": "https://kips.me/kategorija/902/tanjiri",
      "categoryHint": "tableware.plates"
    }
  ]
}
```

- `grossPriceCents` is the shop's **retail price including VAT**, in integer cents, read from text (no
  floating-point arithmetic). The net price, VAT rate, units and the required category attributes are
  D13-A3's job — this is why the output is JSON and not our import CSV.
- `categoryHint` is a guess from the listing, not a checked category.
- **Used by the seed (D13-A3):** `SEED_SCRAPED_DIR=.seed-private/scraped pnpm db:seed` maps these files onto the
  fictional demo suppliers (`src/server/db/seed/scraped-data.ts`; README → Demo accounts). The seed reads only
  `source`, `sourceId`, `name`, `brand`, `grossPriceCents`, `currency` and `categoryHint` — never the URLs.
- **Never commit the output.** Scraped data and real names stay in `.seed-private/`; production shows
  fictional supplier names unless the mentors confirm consent (decision 012 §9).

## Tests

`pnpm test` runs `tools/scraper/**/*.test.ts` with the unit tests: no network (a fake fetch) and no
waiting (a fake clock). The fixtures in `fixtures/` copy the shops' **markup structure** with fictional
products and prices — real pages are not committed. They end in `.html.txt` so Prettier leaves the
markup exactly as the shops write it. If a shop changes its markup, the live run reports
`0 products` for a listing: save the page, update the fixture's structure and the parser together.
