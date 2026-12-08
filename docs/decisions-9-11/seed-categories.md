# Seed — category tree, attribute definitions, demo CSVs (decision 10.10)

Used by `pnpm db:seed` (D3-B3) and the demo CSVs (D6-A2). Rules from decision 10:
- max depth 3; **products only on leaf categories** (marked 🍃);
- child categories **inherit** their ancestors' attributes, no overrides; a key is unique along the path;
- the attribute key carries the canonical unit (`capacity_l`, `power_w`); values are stored only in that unit;
- `F` = filterable (Meilisearch facet/filter), `S` = sortable, `R` = required.
- VAT: seed products at **2100 bps (21 %)**; textiles/hygiene at 21 % as well. Since decision 016 (08.12.2026): **700 bps only for bread, flour, milk and dairy** — in the seed the three dairy products and the flour under `food`; all other food at 2100. **Verify** before a real launch.

## Tree
Since decision 016 (`docs/decisions/016-category-tree-by-supplier-type.md`, 08.12.2026) the roots are the kinds of
supplier that sell there. The roots and `cooking` are shown with the Montenegrin names the seed gives them (the other
names here are English working names; the seed's are Montenegrin too), in the order buyers see them: a root's
position is its index in `ROOT_ORDER` (`src/server/db/seed/catalogue-data.ts`). Paths, slugs and ids did not change.
```
kitchen_equipment                 Ugostiteljska oprema   (was: Kuhinjska oprema)      position 0
├── cooking                       Termička obrada        (was: Kuvanje)
│   ├── combi_ovens 🍃            Combi ovens             (depth 3)
│   └── ranges 🍃                 Ranges & hobs           (depth 3)
└── prep_tables 🍃                Stainless prep tables
refrigeration                     Hlađenje               (was: Rashladna oprema)      position 1
├── under_counter 🍃              Under-counter fridges
├── freezers 🍃                   Freezers
└── display_coolers 🍃            Display coolers
bar                               Bar oprema             (was: Bar)                   position 2
├── coffee_machines 🍃            Coffee machines
├── blenders 🍃                   Blenders
└── ice_makers 🍃                 Ice makers
tableware                         Stolno posuđe i pribor (was: Stolno posuđe)         position 3
├── plates 🍃                     Plates
├── glasses 🍃                    Glasses
└── cutlery 🍃                    Cutlery
hygiene_cosmetics                 Higijena i čišćenje    (was: Higijena i kozmetika)  position 4
├── dishwasher_detergents 🍃      Dishwasher detergents
└── hotel_amenities 🍃            Hotel amenities
textiles                          Hotelski tekstil       (was: Tekstil)               position 5
├── tablecloths 🍃                Tablecloths
├── napkins 🍃                    Napkins
└── uniforms 🍃                   Chef & staff uniforms
food                              Hrana                  (new, decision 016 step 2)   position 6
├── meat_fish 🍃                  Meso i riba
├── dairy 🍃                      Mliječni proizvodi
├── dry_goods 🍃                  Suvi asortiman
├── frozen 🍃                     Smrznuti proizvodi
└── fruit_vegetables 🍃           Voće i povrće
drinks                            Pića                   (new, decision 016 step 2)   position 7
├── water_juices 🍃               Voda i sokovi
├── coffee_tea 🍃                 Kafa i čaj
└── alcohol 🍃                    Alkoholna pića
furniture                         Namještaj              (new, decision 016 step 2)   position 8
├── tables 🍃                     Stolovi
├── chairs 🍃                     Stolice
├── bar_stools 🍃                 Barske stolice
└── outdoor 🍃                    Terasni namještaj
electronics                       Tehnika i elektronika  (new, decision 016 step 2)   position 9
├── pos 🍃                        POS kase i terminali
├── tv_screens 🍃                 TV i ekrani
└── small_electronics 🍃          Mala elektronika
```
`ROOT_ORDER` continues with the roots that come later, each with its products: `home_appliances_decor` (10), `wood` (11), `metal` (12). **The final tree — those roots, their
leaves and the new leaves under the roots above — is in ADR 016**, not here.

`path` = the keys joined with dots, e.g. `kitchen_equipment.cooking.combi_ovens`; `slug` = path with `-` (unique).

## Attribute definitions
Inherited definitions are listed once, on the highest category they belong to.

| Category | key | label | type | unit | flags | enum options / range |
|---|---|---|---|---|---|---|
| kitchen_equipment | `material` | Material | enum | — | F | stainless_steel, aluminium, cast_iron, plastic |
| kitchen_equipment | `width_mm` | Width | number | mm | F S | 100–5000 |
| kitchen_equipment | `depth_mm` | Depth | number | mm | F | 100–2000 |
| cooking | `power_w` | Power | number | W | F S R | 100–60000 |
| cooking | `energy_source` | Energy source | enum | — | F R | electric, gas |
| combi_ovens | `gn_capacity` | GN 1/1 trays | number | pcs | F S R | 1–40 |
| combi_ovens | `steam_generator` | Steam generator | boolean | — | F | |
| ranges | `burners` | Burners / zones | number | pcs | F S R | 1–12 |
| prep_tables | `undershelf` | Undershelf | boolean | — | F | |
| prep_tables | `splashback` | Splashback | boolean | — | F | |
| refrigeration | `power_w` | Power | number | W | F S | 10–5000 |
| refrigeration | `energy_class` | Energy class | enum | — | F | a, b, c, d, e, f, g |
| refrigeration | `temp_min_c` | Min. temperature | number | °C | F | −40–15 |
| under_counter | `capacity_l` | Capacity | number | l | F S R | 50–800 |
| under_counter | `doors` | Doors | number | pcs | F R | 1–4 |
| under_counter | `door_type` | Door type | enum | — | F | solid, glass |
| freezers | `capacity_l` | Capacity | number | l | F S R | 50–2000 |
| freezers | `freezer_type` | Type | enum | — | F R | chest, upright |
| display_coolers | `capacity_l` | Capacity | number | l | F S R | 50–2000 |
| display_coolers | `shelves` | Shelves | number | pcs | F | 1–10 |
| tableware | `material` | Material | enum | — | F R | porcelain, glass, stainless_steel, melamine |
| tableware | `pack_qty` | Pieces per pack | number | pcs | F S | 1–500 |
| tableware | `dishwasher_safe` | Dishwasher safe | boolean | — | F | |
| plates | `diameter_mm` | Diameter | number | mm | F S R | 50–500 |
| plates | `plate_type` | Plate type | enum | — | F | flat, deep, dessert, platter |
| glasses | `volume_ml` | Volume | number | ml | F S R | 20–1500 |
| glasses | `glass_type` | Glass type | enum | — | F R | wine, water, beer, cocktail, shot |
| cutlery | `cutlery_type` | Cutlery type | enum | — | F R | knife, fork, spoon, teaspoon, set |
| textiles | `material` | Material | enum | — | F R | cotton, polyester, cotton_polyester, linen |
| textiles | `colour` | Colour | enum | — | F | white, ivory, black, grey, red, blue |
| textiles | `wash_temp_c` | Max. wash temperature | number | °C | F | 30–95 |
| tablecloths | `width_cm` | Width | number | cm | F S R | 50–400 |
| tablecloths | `length_cm` | Length | number | cm | F S R | 50–600 |
| napkins | `size_cm` | Size (square) | number | cm | F S R | 20–60 |
| uniforms | `garment` | Garment | enum | — | F R | chef_jacket, apron, trousers, shirt |
| uniforms | `size` | Size | enum | — | F R | xs, s, m, l, xl, xxl |
| hygiene_cosmetics | `volume_ml` | Volume | number | ml | F S R | 10–30000 |
| dishwasher_detergents | `usage` | Use | enum | — | F R | washing, rinsing, descaling |
| hotel_amenities | `amenity_type` | Amenity | enum | — | F R | shampoo, shower_gel, soap, lotion, dental_kit |
| hotel_amenities | `pack_qty` | Pieces per pack | number | pcs | F S | 1–1000 |
| bar | `power_w` | Power | number | W | F S | 50–10000 |
| coffee_machines | `groups` | Groups | number | pcs | F S R | 1–4 |
| coffee_machines | `water_connection` | Fixed water connection | boolean | — | F | |
| blenders | `jar_volume_l` | Jar volume | number | l | F S R | 0.5–5 |
| ice_makers | `output_kg_24h` | Output per 24 h | number | kg | F S R | 5–1000 |
| ice_makers | `ice_shape` | Ice shape | enum | — | F | cube, nugget, flake |
| food | `storage` | Storage | enum | — | F R | ambient, chilled, frozen |
| meat_fish | `meat_type` | Kind | enum | — | F R | beef, pork, chicken, lamb, fish, seafood |
| dairy | `dairy_type` | Kind | enum | — | F R | milk, yoghurt, cheese, cream, butter |
| dairy | `fat_pct` | Milk fat | number | % | F S | 0–90 |
| dry_goods | `dry_goods_type` | Kind | enum | — | F R | flour, rice, pasta, sugar, salt, oil |
| frozen | `frozen_type` | Kind | enum | — | F R | vegetables, fruit, potato_products, pastry |
| fruit_vegetables | `produce_type` | Kind | enum | — | F R | fruit, vegetables, herbs |
| fruit_vegetables | `organic` | Organic | boolean | — | F | |
| drinks | `packaging` | Packaging | enum | — | F R | glass_bottle, pet_bottle, can, carton, bag, box, keg |
| water_juices | `drink_type` | Kind | enum | — | F R | still_water, sparkling_water, juice, soft_drink |
| water_juices | `volume_ml` | Volume | number | ml | F S R | 100–20000 |
| coffee_tea | `coffee_tea_type` | Kind | enum | — | F R | coffee_beans, ground_coffee, instant_coffee, tea |
| coffee_tea | `weight_g` | Net weight | number | g | F S R | 10–5000 |
| alcohol | `alcohol_type` | Kind | enum | — | F R | wine, beer, spirits, liqueur |
| alcohol | `volume_ml` | Volume | number | ml | F S R | 20–50000 |
| alcohol | `abv_pct` | Alcohol by volume | number | % | F S R | 0.5–80 |
| furniture | `material` | Material | enum | — | F R | wood, metal, aluminium, plastic, rattan |
| furniture | `stackable` | Stackable | boolean | — | F | |
| tables | `table_shape` | Shape | enum | — | F R | square, rectangular, round |
| tables | `width_cm` | Width (diameter) | number | cm | F S R | 40–300 |
| tables | `seats` | Seats | number | pcs | F S R | 1–12 |
| chairs | `seat_height_cm` | Seat height | number | cm | F S R | 35–60 |
| chairs | `upholstered` | Upholstered | boolean | — | F | |
| bar_stools | `seat_height_cm` | Seat height | number | cm | F S R | 55–90 |
| bar_stools | `backrest` | Backrest | boolean | — | F | |
| outdoor | `outdoor_type` | Kind | enum | — | F R | chair, armchair, table, lounger, parasol |
| outdoor | `foldable` | Foldable | boolean | — | F | |
| electronics | `warranty_months` | Warranty | number | mj. | F S R | 6–60 |
| electronics | `power_w` | Power | number | W | F S | 1–2000 |
| pos | `pos_type` | Kind of device | enum | — | F R | pos_computer, receipt_printer, barcode_scanner, handheld |
| pos | `connection` | Connection | enum | — | F R | usb, ethernet, bluetooth, wifi |
| tv_screens | `screen_size_in` | Screen size (diagonal) | number | in | F S R | 19–100 |
| tv_screens | `resolution` | Resolution | enum | — | F R | hd, full_hd, uhd_4k |
| tv_screens | `smart_tv` | Smart TV | boolean | — | F | |
| small_electronics | `device_type` | Kind of device | enum | — | F R | bluetooth_speaker, power_bank, wifi_router, charger |
| small_electronics | `battery_powered` | Battery powered | boolean | — | F | |

`material`, `power_w`, `capacity_l`, `volume_ml` and `pack_qty` appear in more than one branch. That is allowed: the
key only has to be unique **along one path** (`refrigeration.power_w` and `bar.power_w` are separate definitions).
Under `drinks` the volume is on `water_juices` and `alcohol`, not on the root: coffee and tea are sold by weight, and a
required root attribute must fit every product below it. All drinks are at 2100 bps, alcohol included; excise and
licences for alcohol are not modelled (**verify** before a real launch).
Under `furniture` the root's only required attribute is the material, which every product has; the sizes are on the
leaves. `seat_height_cm` is defined twice, on the sibling leaves `chairs` and `bar_stools`, each with its own range
(a bar stool's seat is higher than a chair's allowed maximum). There is no indoor / outdoor attribute: the leaf
`outdoor` says it. Furniture is sold per piece, at 2100 bps.
Under `electronics` the root's only required attribute is the warranty, which every product has; `power_w` is
optional there (a power bank has no power worth naming) and is a third, separate definition next to the ones under
`refrigeration` and `bar`. The `pos` leaf lists plain hardware only — no fiscal cash register, because fiscalization
is out of scope; the required `connection` is why a cash drawer is not among the kinds. Electronics are sold per
piece, at 2100 bps.

## Demo suppliers and CSV files (D6-A2)
| Supplier | Categories | File(s) | Rows |
|---|---|---|---|
| A — "Gastro Oprema d.o.o." | under_counter, freezers, display_coolers, combi_ovens, prep_tables | one file per category | ≈ 45 |
| B — "Stolni Servis d.o.o." | plates, glasses, cutlery, coffee_machines, display_coolers | one file per category | ≈ 45 |
| C — "Hotel Tekstil d.o.o." | tablecloths, napkins, uniforms, hotel_amenities | one file per category | ≈ 40 |
| Bad file | under_counter (supplier A) | `under_counter_bad_rows.csv` | 20 rows, 8 invalid |

Names use č ć š ž đ (e.g. "Podpultni frižider", "Čaše za vino", "Stolnjak bijeli") so diacritics-tolerant search can be demoed.
Two display coolers share a **GTIN** across suppliers A and B (same model, different price) to demo "compare offers".

### Template (download for a leaf category = fixed columns + its effective attributes)
`under_counter` template header:
```
sku;name;description;brand;gtin;mpn;unit;min_order_qty;order_step;base_price;vat_rate_bps;status;material;width_mm;depth_mm;power_w;energy_class;temp_min_c;capacity_l;doors;door_type
```
- Separator `;` or `,` (auto-detected), UTF-8 (BOM tolerated), max 5,000 rows / 5 MB.
- `base_price` in euros with `.` or `,` as decimal separator and no thousands separator (`489,00` → 48900 cents).
- `status` optional (`draft` default). Enum cells use the option **value** (`stainless_steel`). Booleans: `true/false`, `yes/no`, `1/0`.
- No image column (images are uploaded in the UI; a URL column would be an SSRF risk).

### Deliberate errors in `under_counter_bad_rows.csv` (each must produce one report line)
| Row | Error | Expected message |
|---|---|---|
| 3 | `base_price` = `-12` | price must be a positive number |
| 5 | `capacity_l` = `veliki` | capacity_l must be a number (l) |
| 7 | `capacity_l` = `9000` | capacity_l must be between 50 and 800 |
| 9 | `door_type` = `wood` | door_type must be one of: solid, glass |
| 11 | missing `doors` | doors is required |
| 13 | duplicate `sku` of row 2 | duplicate SKU in file (row 2) |
| 15 | invalid enum value `energy_class` = `a+++` | energy_class must be one of: a … g |
| 17 | `min_order_qty` = `6`, `order_step` = `4` | min_order_qty must be a multiple of order_step |
