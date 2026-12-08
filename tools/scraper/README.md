# Scraper (D11-A3, decision 012 §9)

A standalone tool that reads **listing pages** of two Montenegrin web shops and writes about 40 products
per shop into `.seed-private/scraped/`, with each product's own image in `.seed-private/scraped/images/` — raw material for the demo seed (D13-A3 maps it onto our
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
| `--images-only` | off | Crawl nothing: read the `<source>.json` files already in `--out` and download only the images that are missing |

A full run sends about 10–14 page requests (2 × robots.txt, 4 listings per source, a second page where a
listing has fewer products than its share), then one request per product image — about 80 in all, 3 s
apart, so a few minutes. An image already on disk is not requested again.

**Images for data that is already seeded (issue 313):** use `--images-only`. A new crawl could return other
products than the servers were seeded with; `--images-only` keeps the JSON files exactly as they are:

```
pnpm exec tsx tools/scraper/cli.ts --contact you@example.com --images-only
```

## Images by SKU (issue 313)

A second entry point gives the **generated** seed products (`src/server/db/seed/product-data.ts`) a real photo of
the same product type: `sku-images-cli.ts` reads the mapping `sku-images.tsv` (committed, reviewed like code) and
saves `.seed-private/images/<SKU>.<jpg|png|webp>` — what the seed reads with `SEED_IMAGES_DIR`. Names, SKUs and product
data do not change.

```
pnpm exec tsx tools/scraper/sku-images-cli.ts --contact you@example.com                 # every SKU without a file
pnpm exec tsx tools/scraper/sku-images-cli.ts --contact you@example.com --sku SS-2013    # only these (comma list), replaced
pnpm exec tsx tools/scraper/sku-images-cli.ts --contact you@example.com --sku SS-2013 --candidates   # list, save nothing
pnpm exec tsx tools/scraper/sku-images-cli.ts --sheet-only                               # rebuild the sheet, no requests
pnpm exec tsx tools/scraper/sku-images-cli.ts --contact you@example.com --list https://commons.wikimedia.org/wiki/Category:Napkins
```

One mapping line per generated SKU (a unit test in `product-data.test.ts` keeps SKUs and names in step), tab-separated:
`SKU · our name (for the reviewer) · category listing URL, or - · match`. The match is words that must all be in the
shop's product name (case and diacritics ignored), `-word` to exclude, `#id` to pin one shop product. One shop product
goes to one SKU only, also across runs. Instead of a listing, a line can name a **Wikimedia Commons file page**
(`https://commons.wikimedia.org/wiki/File:…`, no match) — below. `-` = no source: the product keeps the seed's dummy
image. On 08.12.2026: 45 SKUs from the shops, 59 from Commons (the 12 food products of `DT-…`, the 11 drinks of
`ZK-…`, 9 pieces of furniture of `BG-…` and 9 electronic devices of `DZ-…` among them: a shop's food and drink photos show branded retail packs and
bottles, and the one shop checked, voli.me, forbids reuse in its terms — the drinks are shown as a glass or as the
raw product), 11 on the dummy (3 stainless prep tables, 3 chef jackets, chef trousers: no freely licensed photo shows
the type clearly without people, under 5 MB; the folding banquet table `BG-7003`, a draft: the candidates showed a
brand, a hand or another kind of table; and the archived chair `BG-7006`, which gets no image at all; and 2 of the 11 electronics lines — the handheld
terminal `DZ-8004`, a draft: every candidate showed a logo or a home screen on a screen that was on, or was over 5 MB;
and the archived television `DZ-8007`). **For electronics a small maker's name on a bezel or casing is accepted**
(nearly every photo of a screen has one); a dominant logo, people, or somebody else's content on a screen are not —
the screens chosen are off. The barcode scanner's photo shows a corded one: no clean photo of a wireless one exists.

**Listings, not search.** Checked on 08.12.2026: tehnomax's search (`?mod=catalog&op=thm_search`) is disallowed by its
robots.txt; kips.me's `/pretraga` is an autocomplete endpoint that ignores the query. Both shops allow their category
listings, which our two parsers already read. A full run sends about 70 requests (3 s apart, ~4 minutes).

**Wikimedia Commons (types the shops do not sell).** Only pages its robots.txt allows: file pages and category pages
(`--list` prints a category's files and sub-categories). The API (`/w/`) and `Special:` pages are disallowed there and
not used. The image is the **original** on upload.wikimedia.org (allowed by its robots.txt); the previews on
thumb.wikimedia.org are not used, because that host's robots.txt redirects to another host — so an original over
5 MB (the page says its size) is refused before it is requested. Licences (`sources/commons.ts`): CC0 or public domain
first, then CC BY, then CC BY-SA (2.0–4.0); anything else (GFDL alone, NC, ND) is refused, and so is a CC BY(-SA) file
whose page names no author. `sources.json` and the contact sheet record the file page, author and licence. **All 18
photos chosen on 08.12.2026 are CC BY or CC BY-SA: they need a credits line (author, licence, link) wherever they are
shown publicly** — and so do 9 of the 12 food photos added later that day (2 are public domain, 1 is CC0) and 8 of the 11 drink photos (again 2 public domain, 1 CC0) and 7 of the 9 furniture photos (1 public domain, 1 CC0) and 7 of the 9 electronics photos (2 public domain). The app has none, which is one more reason `SEED_IMAGES_DIR` is refused on production; staging is
not public. Photos with identifiable people are not chosen.

**Check every image.** Each run writes `.seed-private/images/contact-sheet.html` (SKU, our name, the image, the shop
product and its URLs; open it from disk) and `sources.json` (where each file came from). A wrong image: fix the line's
match or file page (`--candidates` shows the listing, `--list` a Commons category) and re-run with `--sku <SKU>`, or replace the file by hand. To drop an image,
set the line to `-` **and delete the file** (the sheet warns while it is there). A product that was already seeded with
a real image keeps it (the seed only replaces its own dummy): check the sheet **before** seeding staging; locally,
reset the database or delete the image in the supplier UI and seed again.

## Rules the tool follows

- **robots.txt first.** `client.ts` is the only file that makes requests. It reads a host's
  `robots.txt` before anything else and checks every URL against it (our own group, else `*`; longest
  match wins). A disallowed URL is logged and **not requested**. If `robots.txt` cannot be read (network
  error, 5xx, redirect to another host), nothing on that host is requested.
- **Rate limit.** One request at a time, at least **3 s** between request starts per host — or the
  site's `Crawl-delay`, if that is longer. No retries.
- **Honest User-Agent:**
  `horeca-student-scraper/0.1 (student project, one-off catalogue sample; contact: <--contact>)`.
- **Catalogue data only:** name, brand, product URL, image URL, retail price, and the product's image from
  the listing (the URL the listing shows, at its size — no guessed larger versions). No detail pages, no
  reviews, no accounts, nothing about people.
- **Images (issue 313):** requested through the same client (robots.txt, rate limit, User-Agent, no
  redirects), saved as `images/<source>-<sourceId>.<jpg|png|webp>`. The same rules as the app's upload: the
  type comes from the **first bytes** (not the URL or the header), at most **5 MB**; anything else is logged
  and not saved. **Content decision: the shops' photos are for local and staging only — never production**
  (the seed refuses to run on production when it finds them; README → Demo accounts). The images by SKU go
  through the same client and the same checks, under the same content decision.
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
  `source`, `sourceId`, `name`, `brand`, `grossPriceCents`, `currency` and `categoryHint` — never the URLs —
  and the image files in `images/` (issue 313): a scraped product without a valid image file is not seeded.
- **Never commit the output.** Scraped data and real names stay in `.seed-private/`; production shows
  fictional supplier names unless the mentors confirm consent (decision 012 §9).

## Tests

`pnpm test` runs `tools/scraper/**/*.test.ts` with the unit tests: no network (a fake fetch) and no
waiting (a fake clock). The fixtures in `fixtures/` copy the shops' **markup structure** with fictional
products and prices — real pages are not committed. They end in `.html.txt` so Prettier leaves the
markup exactly as the shops write it. If a shop changes its markup, the live run reports
`0 products` for a listing: save the page, update the fixture's structure and the parser together.
