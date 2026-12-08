# 016 — The category tree follows the kind of supplier

Date 08.12.2026 · Author @MarkoBojich and Bogdan with Claude · **Status: accepted** · D16-A3 · Decided by Marko (option B)

## Context
The seed's tree (decision 10, `docs/decisions-9-11/seed-categories.md`) has six roots that describe kitchen and
hotel goods only. The demo needs a section for every kind of company that sells to hotels, restaurants and cafés —
food, drinks, furniture, electronics — so that each supplier type has its own top-level category and the tree makes
sense to a buyer. Staging and production are already seeded: products, CSV imports and search documents point at the
existing categories by id.

## Decision
- **Top-level categories are the kinds of supplier.** Thirteen roots, in this order (`ROOT_ORDER` in
  `src/server/db/seed/catalogue-data.ts`; a root's position is its index there, so a root added later gets its final
  place and no other root moves again).
- **Step 1 (this decision's PR) changes names and order only.** Every existing path, slug and id stays;
  `refrigeration` and `bar` stay roots. The seed updates a name or a position **only while the row still holds the
  value an earlier seed gave it** (`PREVIOUS_SEED`), in the same transaction as the rest of the catalogue seed. A name
  the admin edited stays; a second run changes nothing; an empty database gets the new values on insert.
- **Step 2 adds the new roots and leaves, one PR per root, always together with its products** — the catalogue never
  shows an empty section (the unit test "every leaf category has at least two products" already refuses one).
- **After a seed run that renamed something, the search index is rebuilt** (`node dist/search-reindex.mjs` in the
  worker container): the documents carry the category names, and the seed enqueues no sync job.

### The tree
Slug = the path with `-` for `.`. Depth ≤ 3. **+** = comes in step 2. Leaf names not listed are unchanged.

| Pos | Path | Name (before) | Children |
|---|---|---|---|
| 0 | `kitchen_equipment` | Ugostiteljska oprema (Kuhinjska oprema) | `cooking` Termička obrada (Kuvanje) → `combi_ovens`, `ranges` · `prep_tables` |
| 1 | `refrigeration` | Hlađenje (Rashladna oprema) | `under_counter`, `freezers`, `display_coolers` |
| 2 | `bar` | Bar oprema (Bar) | `coffee_machines`, `blenders`, `ice_makers` |
| 3 | `tableware` | Stolno posuđe i pribor (Stolno posuđe) | `plates`, `glasses`, `cutlery` |
| 4 | `hygiene_cosmetics` | Higijena i čišćenje (Higijena i kozmetika) | `dishwasher_detergents`, `hotel_amenities`, **+** `cleaning_agents` Sredstva za čišćenje, **+** `disposables` Potrošni materijal |
| 5 | `textiles` | Hotelski tekstil (Tekstil) | `tablecloths`, `napkins`, `uniforms`, **+** `bed_linen` Posteljina, **+** `towels` Peškiri |
| 6 | **+** `food` | Hrana | `meat_fish` Meso i riba · `dairy` Mliječni proizvodi · `dry_goods` Suvi asortiman · `frozen` Smrznuti proizvodi · `fruit_vegetables` Voće i povrće |
| 7 | **+** `drinks` | Pića | `water_juices` Voda i sokovi · `coffee_tea` Kafa i čaj · `alcohol` Alkoholna pića |
| 8 | **+** `furniture` | Namještaj | `tables` Stolovi · `chairs` Stolice · `bar_stools` Barske stolice · `outdoor` Terasni namještaj |
| 9 | **+** `electronics` | Tehnika i elektronika | `pos` POS kase i terminali · `tv_screens` TV i ekrani · `small_electronics` Mala elektronika |
| 10 | **+** `home_appliances_decor` | Kućni aparati i dekoracija | `small_appliances` Mali kućni aparati · `decor` Dekoracija · `lighting` Rasvjeta |
| 11 | **+** `wood` | Drvo i drvni materijal | `boards` Daske · `beams_battens` Grede i letve · `panels` Ploče (šperploča, iverica, MDF) |
| 12 | **+** `metal` | Metal i metalni materijal | `sheets` Limovi · `tubes_profiles` Cijevi i profili · `bars` Šipke |

Wood and metal are last: they are not HoReCa purchases, they are there so those suppliers have a section.
Professional machines stay under the equipment roots; household ones go to `small_appliances`.

### Rules for every step-2 PR
- The root (or the new leaf) comes **with its products**, a demo supplier that sells them, their stock SKUs
  (`stock-data.ts`) and a placeholder palette (`dummy-images.ts`).
- **VAT** (decided by Marko, 08.12): 700 bps only for bread, flour, milk and dairy; 2100 for everything else — 15 % is
  for hospitality services, not goods. The food PR adds an optional `vatRateBps` to `ProductSeed`. *(verify before a
  real launch, like every rate in this repository)*
- **Units:** the existing enum only (`piece`, `box`, `pack`, `kg`, `l`, `m`) — no schema change. Wood and metal are
  sold per piece (a board, a sheet, a 6 m bar), per metre or per kilogram.
- **Inherited attributes:** a new leaf inherits its root's definitions. `disposables` must not get the hygiene root's
  required `volume_ml`: its PR moves that definition down to the leaves that keep it (`dishwasher_detergents`,
  `hotel_amenities`, `cleaning_agents`) in the same seed transaction, at the same column position. `bed_linen` and
  `towels` keep the textile root's material, colour and washing temperature.
- A key stays unique along a path; a category with products gets no children; depth ≤ 3.

## Alternatives rejected (and why)
- **Move `refrigeration` and `bar` under one equipment root** (option A). One tidy root, but it changes eight paths
  and three depths on seeded servers, needs the root's attribute definitions moved down so fridges do not inherit
  them, and touches the product data, the scraped-data mapping, the placeholder images and two integration tests —
  three days before the freeze, for something a buyer sees as one more click. Three equipment roots next to each
  other say the same thing.
- **A SQL migration for the names.** Category names are data the admin edits; a migration would overwrite an edited
  name and would run where no category exists yet (CI). The seed already owns these rows.
- **All new roots at once, empty.** Seven sections with a count of 0 until their products exist.
- **Position by place in `CATEGORY_TREE`.** Adding `furniture` before `food` would shift every root after it on a
  seeded server and need a second reorder.

## Consequences (code, schema, tasks, docs to update)
- No schema change, no migration, no new action (no matrix row).
- `catalogue-data.ts`: new names, `ROOT_ORDER`, `PREVIOUS_SEED`; `catalogue.ts`: the rename / reorder step and the
  result fields `categoriesRenamed`, `categoriesReordered`.
- `docs/decisions-9-11/seed-categories.md` stays as the source of the attribute definitions; its root names (English
  working names) and "six roots" are superseded by the table above.
- README → Demo accounts: seed, then reindex, on each server. `TASKS.md`: D16-A3.
- Known gap: sibling names are unique only in the category service. A root made by hand with one of the new names
  would stand next to the renamed one — check each server before the first run.
