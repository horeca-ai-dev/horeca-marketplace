/**
 * Category tree and attribute definitions (D3-B2) — from docs/decisions-9-11/seed-categories.md.
 *
 * Keys, units and ranges are the source's; **names, labels and enum labels are Montenegrin** (ijekavian,
 * Latin) because buyers see them on screen and the platform admin edits them later (decision 012 §10).
 * Machine keys (`capacity_l`, `stainless_steel`) stay English: they appear in JSONB, CSV headers and search.
 *
 * Rules (decision 10): max depth 3 · products only on leaf categories · a child inherits its ancestors'
 * attributes with no overrides · a key is unique along one path (it may repeat in another branch) ·
 * values are stored only in the canonical unit named by the key.
 *
 * Decision 016: the roots are the kinds of SUPPLIER that sell there. Their names and their order (`ROOT_ORDER`)
 * follow that; paths, slugs and ids are the old ones. The names and positions the seed gave before are in
 * `PREVIOUS_SEED`, so a database seeded earlier is brought to the same state (catalogue.ts).
 */
import type { AttributeDefinition } from "@/server/domain/attributes";

export type AttributeSeed = {
  key: string;
  label: string;
  type: "number" | "enum" | "boolean";
  unit?: string;
  required: boolean;
  filterable: boolean;
  sortable: boolean;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
};

export type CategorySeed = {
  key: string;
  name: string;
  attributes: AttributeSeed[];
  children: CategorySeed[];
};

/** Flags as a string: F = filterable, S = sortable, R = required (the notation of seed-categories.md). */
function flags(f: string) {
  return {
    filterable: f.includes("F"),
    sortable: f.includes("S"),
    required: f.includes("R"),
  };
}

const num = (
  key: string,
  label: string,
  unit: string,
  f: string,
  min: number,
  max: number,
): AttributeSeed => ({
  key,
  label,
  type: "number",
  unit,
  min,
  max,
  ...flags(f),
});

const choice = (
  key: string,
  label: string,
  f: string,
  options: [value: string, label: string][],
): AttributeSeed => ({
  key,
  label,
  type: "enum",
  options: options.map(([value, text]) => ({ value, label: text })),
  ...flags(f),
});

const yesNo = (key: string, label: string, f: string): AttributeSeed => ({
  key,
  label,
  type: "boolean",
  ...flags(f),
});

const node = (
  key: string,
  name: string,
  attributes: AttributeSeed[] = [],
  children: CategorySeed[] = [],
): CategorySeed => ({ key, name, attributes, children });

/**
 * The roots in the order buyers see them (decision 016): a root's `position` is its index HERE, not its place in
 * `CATEGORY_TREE`. The list already names the roots that come later, each with its products (`home_appliances_decor` … `metal`), so
 * a new root gets its final place whichever is added first and no existing root has to move again.
 */
export const ROOT_ORDER = [
  "kitchen_equipment",
  "refrigeration",
  "bar",
  "tableware",
  "hygiene_cosmetics",
  "textiles",
  "food",
  "drinks",
  "furniture",
  "electronics",
  "home_appliances_decor",
  "wood",
  "metal",
] as const;

/**
 * What the seed gave these categories BEFORE decision 016. The seed changes a name or a position only while the
 * row still holds the value listed here — a name the admin edited is not one of them and stays.
 */
export const PREVIOUS_SEED: {
  path: string;
  name?: string;
  position?: number;
}[] = [
  { path: "kitchen_equipment", name: "Kuhinjska oprema" },
  { path: "kitchen_equipment.cooking", name: "Kuvanje" },
  { path: "refrigeration", name: "Rashladna oprema" },
  { path: "bar", name: "Bar", position: 5 },
  { path: "tableware", name: "Stolno posuđe", position: 2 },
  { path: "hygiene_cosmetics", name: "Higijena i kozmetika" },
  { path: "textiles", name: "Tekstil", position: 3 },
];

export const CATEGORY_TREE: CategorySeed[] = [
  node(
    "kitchen_equipment",
    "Ugostiteljska oprema",
    [
      choice("material", "Materijal", "F", [
        ["stainless_steel", "Nerđajući čelik"],
        ["aluminium", "Aluminijum"],
        ["cast_iron", "Liveno gvožđe"],
        ["plastic", "Plastika"],
      ]),
      num("width_mm", "Širina", "mm", "FS", 100, 5000),
      num("depth_mm", "Dubina", "mm", "F", 100, 2000),
    ],
    [
      node(
        "cooking",
        "Termička obrada",
        [
          num("power_w", "Snaga", "W", "FSR", 100, 60000),
          choice("energy_source", "Izvor energije", "FR", [
            ["electric", "Struja"],
            ["gas", "Gas"],
          ]),
        ],
        [
          node("combi_ovens", "Kombinovane pećnice", [
            num("gn_capacity", "Broj GN 1/1 posuda", "pcs", "FSR", 1, 40),
            yesNo("steam_generator", "Generator pare", "F"),
          ]),
          node("ranges", "Šporeti i ploče", [
            num("burners", "Broj plamenika / zona", "pcs", "FSR", 1, 12),
          ]),
        ],
      ),
      node("prep_tables", "Radni stolovi od nerđajućeg čelika", [
        yesNo("undershelf", "Donja polica", "F"),
        yesNo("splashback", "Zadnja zaštitna ivica", "F"),
      ]),
    ],
  ),
  node(
    "refrigeration",
    "Hlađenje",
    [
      num("power_w", "Snaga", "W", "FS", 10, 5000),
      choice("energy_class", "Energetska klasa", "F", [
        ["a", "A"],
        ["b", "B"],
        ["c", "C"],
        ["d", "D"],
        ["e", "E"],
        ["f", "F"],
        ["g", "G"],
      ]),
      num("temp_min_c", "Minimalna temperatura", "°C", "F", -40, 15),
    ],
    [
      node("under_counter", "Podpultni frižideri", [
        num("capacity_l", "Zapremina", "l", "FSR", 50, 800),
        num("doors", "Broj vrata", "pcs", "FR", 1, 4),
        choice("door_type", "Vrsta vrata", "F", [
          ["solid", "Puna"],
          ["glass", "Staklena"],
        ]),
      ]),
      node("freezers", "Zamrzivači", [
        num("capacity_l", "Zapremina", "l", "FSR", 50, 2000),
        choice("freezer_type", "Vrsta zamrzivača", "FR", [
          ["chest", "Horizontalni (škrinja)"],
          ["upright", "Uspravni"],
        ]),
      ]),
      node("display_coolers", "Rashladne vitrine", [
        num("capacity_l", "Zapremina", "l", "FSR", 50, 2000),
        num("shelves", "Broj polica", "pcs", "F", 1, 10),
      ]),
    ],
  ),
  node(
    "tableware",
    "Stolno posuđe i pribor",
    [
      choice("material", "Materijal", "FR", [
        ["porcelain", "Porcelan"],
        ["glass", "Staklo"],
        ["stainless_steel", "Nerđajući čelik"],
        ["melamine", "Melamin"],
      ]),
      num("pack_qty", "Komada u pakovanju", "pcs", "FS", 1, 500),
      yesNo("dishwasher_safe", "Može u mašinu za suđe", "F"),
    ],
    [
      node("plates", "Tanjiri", [
        num("diameter_mm", "Prečnik", "mm", "FSR", 50, 500),
        choice("plate_type", "Vrsta tanjira", "F", [
          ["flat", "Plitki"],
          ["deep", "Duboki"],
          ["dessert", "Desertni"],
          ["platter", "Servirni"],
        ]),
      ]),
      node("glasses", "Čaše", [
        num("volume_ml", "Zapremina", "ml", "FSR", 20, 1500),
        choice("glass_type", "Vrsta čaše", "FR", [
          ["wine", "Za vino"],
          ["water", "Za vodu"],
          ["beer", "Za pivo"],
          ["cocktail", "Za koktele"],
          ["shot", "Za žestoka pića"],
        ]),
      ]),
      node("cutlery", "Escajg", [
        choice("cutlery_type", "Vrsta escajga", "FR", [
          ["knife", "Nož"],
          ["fork", "Viljuška"],
          ["spoon", "Kašika"],
          ["teaspoon", "Kašičica"],
          ["set", "Komplet"],
        ]),
      ]),
    ],
  ),
  node(
    "textiles",
    "Hotelski tekstil",
    [
      choice("material", "Materijal", "FR", [
        ["cotton", "Pamuk"],
        ["polyester", "Poliester"],
        ["cotton_polyester", "Pamuk i poliester"],
        ["linen", "Lan"],
      ]),
      choice("colour", "Boja", "F", [
        ["white", "Bijela"],
        ["ivory", "Krem"],
        ["black", "Crna"],
        ["grey", "Siva"],
        ["red", "Crvena"],
        ["blue", "Plava"],
      ]),
      num("wash_temp_c", "Najviša temperatura pranja", "°C", "F", 30, 95),
    ],
    [
      node("tablecloths", "Stolnjaci", [
        num("width_cm", "Širina", "cm", "FSR", 50, 400),
        num("length_cm", "Dužina", "cm", "FSR", 50, 600),
      ]),
      node("napkins", "Salvete", [
        num("size_cm", "Veličina (stranica kvadrata)", "cm", "FSR", 20, 60),
      ]),
      node("uniforms", "Uniforme za kuhinju i osoblje", [
        choice("garment", "Odjevni predmet", "FR", [
          ["chef_jacket", "Kuvarska bluza"],
          ["apron", "Kecelja"],
          ["trousers", "Pantalone"],
          ["shirt", "Košulja"],
        ]),
        choice("size", "Veličina", "FR", [
          ["xs", "XS"],
          ["s", "S"],
          ["m", "M"],
          ["l", "L"],
          ["xl", "XL"],
          ["xxl", "XXL"],
        ]),
      ]),
    ],
  ),
  node(
    "hygiene_cosmetics",
    "Higijena i čišćenje",
    [num("volume_ml", "Zapremina", "ml", "FSR", 10, 30000)],
    [
      node("dishwasher_detergents", "Deterdženti za mašine za suđe", [
        choice("usage", "Namjena", "FR", [
          ["washing", "Pranje"],
          ["rinsing", "Ispiranje"],
          ["descaling", "Uklanjanje kamenca"],
        ]),
      ]),
      node("hotel_amenities", "Hotelska kozmetika", [
        choice("amenity_type", "Vrsta proizvoda", "FR", [
          ["shampoo", "Šampon"],
          ["shower_gel", "Gel za tuširanje"],
          ["soap", "Sapun"],
          ["lotion", "Losion"],
          ["dental_kit", "Set za njegu zuba"],
        ]),
        num("pack_qty", "Komada u pakovanju", "pcs", "FS", 1, 1000),
      ]),
    ],
  ),
  node(
    "bar",
    "Bar oprema",
    [num("power_w", "Snaga", "W", "FS", 50, 10000)],
    [
      node("coffee_machines", "Aparati za kafu", [
        num("groups", "Broj grupa", "pcs", "FSR", 1, 4),
        yesNo("water_connection", "Fiksni priključak na vodu", "F"),
      ]),
      node("blenders", "Blenderi", [
        num("jar_volume_l", "Zapremina posude", "l", "FSR", 0.5, 5),
      ]),
      node("ice_makers", "Aparati za led", [
        num("output_kg_24h", "Proizvodnja za 24 h", "kg", "FSR", 5, 1000),
        choice("ice_shape", "Oblik leda", "F", [
          ["cube", "Kocka"],
          ["nugget", "Nugat"],
          ["flake", "Ljuspice"],
        ]),
      ]),
    ],
  ),
  // Decision 016, step 2: the first new root. Its products are in product-data.ts (supplier-d).
  node(
    "food",
    "Hrana",
    [
      choice("storage", "Način čuvanja", "FR", [
        ["ambient", "Sobna temperatura"],
        ["chilled", "Rashlađeno"],
        ["frozen", "Smrznuto"],
      ]),
    ],
    [
      node("meat_fish", "Meso i riba", [
        choice("meat_type", "Vrsta", "FR", [
          ["beef", "Junetina"],
          ["pork", "Svinjetina"],
          ["chicken", "Piletina"],
          ["lamb", "Jagnjetina"],
          ["fish", "Riba"],
          ["seafood", "Plodovi mora"],
        ]),
      ]),
      node("dairy", "Mliječni proizvodi", [
        choice("dairy_type", "Vrsta", "FR", [
          ["milk", "Mlijeko"],
          ["yoghurt", "Jogurt"],
          ["cheese", "Sir"],
          ["cream", "Pavlaka"],
          ["butter", "Maslac"],
        ]),
        num("fat_pct", "Mliječna mast", "%", "FS", 0, 90),
      ]),
      node("dry_goods", "Suvi asortiman", [
        choice("dry_goods_type", "Vrsta", "FR", [
          ["flour", "Brašno"],
          ["rice", "Pirinač"],
          ["pasta", "Tjestenina"],
          ["sugar", "Šećer"],
          ["salt", "So"],
          ["oil", "Ulje"],
        ]),
      ]),
      node("frozen", "Smrznuti proizvodi", [
        choice("frozen_type", "Vrsta", "FR", [
          ["vegetables", "Povrće"],
          ["fruit", "Voće"],
          ["potato_products", "Proizvodi od krompira"],
          ["pastry", "Tijesta"],
        ]),
      ]),
      node("fruit_vegetables", "Voće i povrće", [
        choice("produce_type", "Vrsta", "FR", [
          ["fruit", "Voće"],
          ["vegetables", "Povrće"],
          ["herbs", "Začinsko bilje"],
        ]),
        yesNo("organic", "Organsko", "F"),
      ]),
    ],
  ),
  // Decision 016, step 2: drinks. Its products are in product-data.ts (supplier-e). The volume is on the two
  // leaves that are sold by volume, not on the root: coffee and tea are sold by weight.
  node(
    "drinks",
    "Pića",
    [
      choice("packaging", "Ambalaža", "FR", [
        ["glass_bottle", "Staklena boca"],
        ["pet_bottle", "PET boca"],
        ["can", "Limenka"],
        ["carton", "Tetrapak"],
        ["bag", "Kesa"],
        ["box", "Kutija"],
        ["keg", "Bure"],
      ]),
    ],
    [
      node("water_juices", "Voda i sokovi", [
        choice("drink_type", "Vrsta", "FR", [
          ["still_water", "Negazirana voda"],
          ["sparkling_water", "Gazirana voda"],
          ["juice", "Sok"],
          ["soft_drink", "Gazirani sok"],
        ]),
        num("volume_ml", "Zapremina", "ml", "FSR", 100, 20000),
      ]),
      node("coffee_tea", "Kafa i čaj", [
        choice("coffee_tea_type", "Vrsta", "FR", [
          ["coffee_beans", "Kafa u zrnu"],
          ["ground_coffee", "Mljevena kafa"],
          ["instant_coffee", "Instant kafa"],
          ["tea", "Čaj"],
        ]),
        num("weight_g", "Neto masa", "g", "FSR", 10, 5000),
      ]),
      node("alcohol", "Alkoholna pića", [
        choice("alcohol_type", "Vrsta", "FR", [
          ["wine", "Vino"],
          ["beer", "Pivo"],
          ["spirits", "Žestoka pića"],
          ["liqueur", "Liker"],
        ]),
        num("volume_ml", "Zapremina", "ml", "FSR", 20, 50000),
        num("abv_pct", "Alkohol", "%", "FSR", 0.5, 80),
      ]),
    ],
  ),
  // Decision 016, step 2: furniture. Its products are in product-data.ts (supplier-f). The root's one required
  // attribute, the material, fits everything below it; sizes are on the leaves (a table has a width and seats,
  // a chair a seat height). The two `seat_height_cm` definitions are on sibling leaves, so the key stays unique
  // along each path, and each has its own range.
  node(
    "furniture",
    "Namještaj",
    [
      choice("material", "Materijal", "FR", [
        ["wood", "Drvo"],
        ["metal", "Metal"],
        ["aluminium", "Aluminijum"],
        ["plastic", "Plastika"],
        ["rattan", "Ratan"],
      ]),
      yesNo("stackable", "Može se slagati", "F"),
    ],
    [
      node("tables", "Stolovi", [
        choice("table_shape", "Oblik", "FR", [
          ["square", "Kvadratni"],
          ["rectangular", "Pravougaoni"],
          ["round", "Okrugli"],
        ]),
        num("width_cm", "Širina (prečnik)", "cm", "FSR", 40, 300),
        num("seats", "Broj mjesta", "pcs", "FSR", 1, 12),
      ]),
      node("chairs", "Stolice", [
        num("seat_height_cm", "Visina sjedišta", "cm", "FSR", 35, 60),
        yesNo("upholstered", "Tapacirana", "F"),
      ]),
      node("bar_stools", "Barske stolice", [
        num("seat_height_cm", "Visina sjedišta", "cm", "FSR", 55, 90),
        yesNo("backrest", "Sa naslonom", "F"),
      ]),
      node("outdoor", "Terasni namještaj", [
        choice("outdoor_type", "Vrsta", "FR", [
          ["chair", "Stolica"],
          ["armchair", "Fotelja"],
          ["table", "Sto"],
          ["lounger", "Ležaljka"],
          ["parasol", "Suncobran"],
        ]),
        yesNo("foldable", "Sklopivo", "F"),
      ]),
    ],
  ),
  // Decision 016, step 2: electronics. Its products are in product-data.ts (supplier-g). The root's one required
  // attribute, the warranty, fits everything below it; the power is optional (a power bank has none worth naming).
  // `power_w` also exists under `refrigeration` and `bar` — other paths, so the key stays unique along each.
  node(
    "electronics",
    "Tehnika i elektronika",
    [
      num("warranty_months", "Garancija", "mj.", "FSR", 6, 60),
      num("power_w", "Snaga", "W", "FS", 1, 2000),
    ],
    [
      node("pos", "POS kase i terminali", [
        choice("pos_type", "Vrsta uređaja", "FR", [
          ["pos_computer", "POS računar"],
          ["receipt_printer", "Štampač računa"],
          ["barcode_scanner", "Bar-kod čitač"],
          ["handheld", "Ručni terminal"],
        ]),
        choice("connection", "Povezivanje", "FR", [
          ["usb", "USB"],
          ["ethernet", "Ethernet"],
          ["bluetooth", "Bluetooth"],
          ["wifi", "Wi-Fi"],
        ]),
      ]),
      node("tv_screens", "TV i ekrani", [
        num("screen_size_in", "Dijagonala ekrana", "in", "FSR", 19, 100),
        choice("resolution", "Rezolucija", "FR", [
          ["hd", "HD"],
          ["full_hd", "Full HD"],
          ["uhd_4k", "4K"],
        ]),
        yesNo("smart_tv", "Smart TV", "F"),
      ]),
      node("small_electronics", "Mala elektronika", [
        choice("device_type", "Vrsta uređaja", "FR", [
          ["bluetooth_speaker", "Bluetooth zvučnik"],
          ["power_bank", "Prenosna baterija"],
          ["wifi_router", "Wi-Fi ruter"],
          ["charger", "Punjač"],
        ]),
        yesNo("battery_powered", "Rad na bateriju", "F"),
      ]),
    ],
  ),
];

export type FlatCategory = {
  /** ltree path, e.g. `refrigeration.under_counter`. */
  path: string;
  /** The path with `-` instead of `.` (unique). */
  slug: string;
  name: string;
  depth: number;
  /** Position among siblings, 0-based. A root's is its index in `ROOT_ORDER`. */
  position: number;
  parentPath: string | null;
  isLeaf: boolean;
  /** Only this category's own definitions — inherited ones are on its ancestors. */
  attributes: AttributeSeed[];
};

/** Parents come before their children, so inserting in this order always satisfies the parent FK. */
export function flattenCategories(
  tree: CategorySeed[] = CATEGORY_TREE,
): FlatCategory[] {
  const out: FlatCategory[] = [];
  const walk = (
    nodes: CategorySeed[],
    parentPath: string | null,
    depth: number,
  ) => {
    nodes.forEach((n, index) => {
      const path = parentPath ? `${parentPath}.${n.key}` : n.key;
      const position = parentPath
        ? index
        : (ROOT_ORDER as readonly string[]).indexOf(n.key);
      if (position < 0) throw new Error(`Root ${n.key} is not in ROOT_ORDER`);
      out.push({
        path,
        slug: path.replace(/\./g, "-"),
        name: n.name,
        depth,
        position,
        parentPath,
        isLeaf: n.children.length === 0,
        attributes: n.attributes,
      });
      walk(n.children, path, depth + 1);
    });
  };
  walk(tree, null, 1);
  return out;
}

/**
 * The attribute definitions a leaf really has — its own and its ancestors' — in the shape `loadAttributeDefinitions`
 * returns from the database, so the seed data can be checked with `attributeValuesSchema` before it reaches it.
 */
export function seedDefinitionsOf(
  path: string,
  flat: FlatCategory[] = flattenCategories(),
): AttributeDefinition[] {
  const parts = path.split(".");
  return parts.flatMap((_, i) => {
    const ancestor = flat.find(
      (c) => c.path === parts.slice(0, i + 1).join("."),
    );
    return (ancestor?.attributes ?? []).map((a) => ({
      key: a.key,
      label: a.label,
      type: a.type,
      unit: a.unit ?? null,
      required: a.required,
      options: a.options ?? null,
      minValue: a.min === undefined ? null : String(a.min),
      maxValue: a.max === undefined ? null : String(a.max),
      isActive: true,
    }));
  });
}
