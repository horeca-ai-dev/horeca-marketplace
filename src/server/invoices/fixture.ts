/**
 * A made-up pro-forma for tests and `pnpm invoice:preview` (D13-A1): three suppliers, 47 lines (four A4 pages),
 * long names, every VAT rate, č ć š ž đ. The amounts are consistent because they come from money.ts — the
 * template itself calculates nothing.
 */
import { lineAmounts, sumAmounts } from "@/server/domain/money";
import type { ProformaLine, ProformaSection } from "@/lib/schemas/proforma";
import type { ProformaInvoiceInput } from "./invoice-html";

type Product = [name: string, unit: string, priceCents: number, vatBps: number];

const LONG_NAME =
  "Profesionalna konvekcijska peć sa parnim ovlaživanjem, 10 nivoa GN 1/1, programabilna, sa sondom za temperaturu jezgra i automatskim pranjem komore — nerđajući čelik AISI 304";

const SUPPLIERS: { name: string; prefix: string; products: Product[] }[] = [
  {
    name: "Gastro Oprema d.o.o.",
    prefix: "GO",
    products: [
      [LONG_NAME, "piece", 648900, 2100],
      ["Šerpa duboka sa poklopcem 50 l, nerđajući čelik", "piece", 11850, 2100],
      ["Tiganj za palačinke Ø 28 cm, čelični", "piece", 2490, 2100],
      ["Nož kuvarski 25 cm, kovani", "piece", 4590, 2100],
      ["Daska za sječenje HACCP, žuta 60 × 40 cm", "piece", 1890, 2100],
      ["Čaša za vodu 300 ml, kaljeno staklo", "box", 1440, 2100],
      ["Tanjir plitki Ø 27 cm, porcelan", "box", 3960, 2100],
      ["Šolja za espreso sa tacnom 80 ml", "pack", 2150, 2100],
      ["Kutlača 0,25 l, jednodijelna", "piece", 690, 2100],
      ["Đevđir konusni Ø 24 cm", "piece", 1320, 2100],
      ["Termometar ubodni digitalni −50 do +300 °C", "piece", 1790, 2100],
      ["Gastro posuda GN 1/1, dubina 65 mm", "piece", 1150, 2100],
      ["Vaga kuhinjska do 15 kg, podjela 1 g", "piece", 5400, 2100],
      ["Krpa od mikrovlakana 40 × 40 cm", "pack", 890, 2100],
      ["Stolnjak pamučni 140 × 140 cm, bijeli", "piece", 1650, 2100],
      ["Platno za poliranje čaša, laneno", "m", 780, 2100],
      // 17 pieces: a line and a section total above 100.000 € (the money columns must hold 999.999,99 €).
      [
        "Linija za pranje posuđa, tunelska, 200 korpi/h",
        "piece",
        2489000,
        2100,
      ],
    ],
  },
  {
    name: "Mljekara Đurđevića Tara a.d.",
    prefix: "MT",
    products: [
      ["Mlijeko svježe 3,2 % m.m., 1 l", "l", 95, 700],
      ["Jogurt čvrsti 2,8 % m.m., čaša 180 g", "pack", 420, 700],
      ["Pavlaka kisela 20 % m.m., kanta 5 kg", "piece", 1480, 700],
      ["Sir trapist, kolut", "kg", 890, 700],
      ["Sir njeguški u ulju, tegla 3 kg", "piece", 3250, 700],
      ["Kajmak mladi, rinfuz", "kg", 1340, 700],
      ["Maslac 82 % m.m., blok 1 kg", "kg", 1120, 700],
      ["Šlag pavlaka za kuvanje 35 % m.m., 1 l", "l", 460, 700],
      ["Sladoled vanila, kada 5 l", "piece", 1590, 2100],
      ["Hljeb integralni rezani 500 g", "piece", 135, 0],
      ["Brašno pšenično T-500, džak 25 kg", "piece", 1450, 0],
      ["Jaja klasa A, veličina L, kutija 360 kom", "box", 5760, 700],
      ["Skuta svježa, kanta 2 kg", "piece", 980, 700],
      ["Pršut njeguški bez kosti, narezan <vakuum> & dimljen", "kg", 2890, 700],
      ["Šećer kristal, vreća 50 kg", "piece", 4200, 0],
      ["Ulje suncokretovo, kanister 10 l", "piece", 1690, 0],
      ["So morska sitna, vreća 25 kg", "piece", 875, 0],
      ["Kisela voda 0,25 l, gajba 24 kom", "box", 960, 2100],
      ["Sok od šljive i đumbira 1 l", "l", 185, 2100],
      ["Kafa espreso u zrnu, 1 kg", "kg", 1790, 2100],
    ],
  },
  {
    name: "Hotelska higijena „Čisto & Žustro“ d.o.o. Herceg Novi",
    prefix: "HH",
    products: [
      [
        "Posteljina hotelska saten 200 TC, komplet za bračni ležaj",
        "pack",
        3890,
        1500,
      ],
      ["Peškir frotir 500 g/m², 70 × 140 cm, bijeli", "piece", 940, 1500],
      ["Bade-mantil vafel, univerzalna veličina", "piece", 2450, 1500],
      ["Jastuk antialergijski 50 × 70 cm", "piece", 1280, 1500],
      ["Šampon i gel za tuširanje 30 ml, kutija 300 kom", "box", 5400, 2100],
      ["Sapun tečni antibakterijski, kanister 5 l", "piece", 1190, 2100],
      ["Sredstvo za mašinsko pranje posuđa, 20 kg", "piece", 4350, 2100],
      ["Toalet papir troslojni, paket 64 rolne", "pack", 1980, 2100],
      ["Kese za smeće 120 l, rolna 25 kom", "pack", 390, 2100],
      ["Rukavice nitrilne bez pudera, veličina M, 100 kom", "box", 720, 2100],
    ],
  },
];

function sectionOf(
  supplier: (typeof SUPPLIERS)[number],
  index: number,
): ProformaSection {
  const lines: ProformaLine[] = supplier.products.map(
    ([name, unit, unit_price_cents, vat_rate_bps], position) => {
      const quantity = 1 + ((position * 7 + index * 3) % 24);
      const sum = lineAmounts({
        unitPriceCents: unit_price_cents,
        quantity,
        vatRateBps: vat_rate_bps,
      });
      return {
        sku: `${supplier.prefix}-${String(position + 1).padStart(4, "0")}`,
        name,
        unit,
        quantity,
        unit_price_cents,
        vat_rate_bps,
        net_cents: sum.netCents,
        vat_cents: sum.vatCents,
        gross_cents: sum.grossCents,
      };
    },
  );
  const total = sumAmounts(
    lines.map((line) => ({
      netCents: line.net_cents,
      vatCents: line.vat_cents,
      grossCents: line.gross_cents,
    })),
  );
  return {
    sub_order_number: `ORD-2026-000042-${index + 1}`,
    supplier_org_id: `00000000-0000-4000-8000-00000000000${index + 1}`,
    supplier_name: supplier.name,
    lines,
    net_cents: total.netCents,
    vat_cents: total.vatCents,
    gross_cents: total.grossCents,
  };
}

export function fixtureInvoice(): ProformaInvoiceInput {
  const sections = SUPPLIERS.map(sectionOf);
  const lines = sections.flatMap((section) => section.lines);
  const amountsOf = (of: readonly ProformaLine[]) =>
    sumAmounts(
      of.map((line) => ({
        netCents: line.net_cents,
        vatCents: line.vat_cents,
        grossCents: line.gross_cents,
      })),
    );
  const rates = [...new Set(lines.map((line) => line.vat_rate_bps))].sort(
    (a, b) => a - b,
  );
  return {
    number: "PF-2026-000042",
    // 23:30 UTC is already 05.12 in Podgorica: the printed date must follow the app's time zone.
    issuedAt: new Date("2026-12-04T23:30:00Z"),
    dueDate: "2026-12-13",
    paymentReference: "2026000042",
    issuerSnapshot: {
      legal_name: "HoReCa Market d.o.o.",
      tax_id: "02000001",
      vat_number: null,
      address: "Bulevar Džordža Vašingtona 98, 81000 Podgorica",
      iban: "ME25000000000000000001",
      bank_name: "Demo banka a.d.",
    },
    buyerSnapshot: {
      legal_name:
        "Hotel i restoran „Žuta kuća na Šćepan polju“ — ugostiteljstvo, turizam i ketering d.o.o.",
      tax_id: "02345678",
      vat_number: "30/31-12345-6",
      address_line: "Šetalište Pet Danica 12, lokal 3",
      city: "Herceg Novi",
      postal_code: "85340",
      country: "ME",
    },
    contentSnapshot: { order_number: "ORD-2026-000042", sections },
    vatBreakdown: rates.map((rate) => {
      const sum = amountsOf(lines.filter((l) => l.vat_rate_bps === rate));
      return {
        rate_bps: rate,
        net_cents: sum.netCents,
        vat_cents: sum.vatCents,
      };
    }),
    ...amountsOf(lines),
  };
}
