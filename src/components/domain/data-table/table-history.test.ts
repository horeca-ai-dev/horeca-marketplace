/**
 * Table state changes REPLACE the history entry (table-url.ts → TABLE_LINK): sort, page and filter
 * links of the real components are rendered and their <Link> props checked, so a link that forgets
 * `{...TABLE_LINK}` (and would push an entry per click — Back replaying every filter) fails here.
 * The row link is the exception on purpose: it leaves the list for another page, which is a new entry.
 */
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../../../messages/sr-Latn-ME.json";

type LinkProps = { href: string; replace?: boolean; scroll?: boolean };
const links: LinkProps[] = [];

vi.mock("next/link", () => ({
  default: ({ children, ...props }: LinkProps & { children: ReactNode }) => {
    links.push(props);
    return createElement("a", { href: props.href }, children);
  },
}));
const PATH = "/dobavljac/proizvodi";
vi.mock("next/navigation", () => ({
  usePathname: () => PATH,
  useSearchParams: () => new URLSearchParams("q=kafa&sort=name&page=2"),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

const { DataTable } = await import("./data-table");
const { dataTableColumns } = await import("./columns");
const { ProductsToolbar } =
  await import("@/app/dobavljac/proizvodi/products-toolbar");

function render(node: ReactNode) {
  // A props object, like form-method.test.ts: children are required by the provider's type.
  const props = {
    locale: "sr-Latn-ME",
    timeZone: "Europe/Podgorica",
    messages,
    children: node,
  } as const;
  return renderToStaticMarkup(createElement(NextIntlClientProvider, props));
}

type Row = { id: string; name: string };

beforeEach(() => {
  links.length = 0;
});

describe("table links replace the history entry", () => {
  it("DataTable: sort headers and page buttons replace; the row link (another page) does not", () => {
    const col = dataTableColumns<Row>();
    const html = render(
      createElement(DataTable<Row>, {
        caption: "Proizvodi",
        columns: col.columns([
          col.accessor("name", {
            header: "Naziv",
            meta: { mobile: "title", sortKey: "name" },
          }),
        ]),
        data: [{ id: "p1", name: "Kafa" }],
        getRowId: (r) => r.id,
        rowLabel: (r) => r.name,
        rowHref: (r) => `${PATH}/${r.id}/edit`,
        empty: null,
        pagination: { page: 2, pageSize: 1, total: 3 },
      }),
    );

    const tableLinks = links.filter((l) => !l.href.endsWith("/edit"));
    // The sort header, "Prethodna" and "Sljedeća".
    expect(tableLinks.map((l) => l.href).sort()).toEqual(
      [
        `${PATH}?q=kafa&sort=name&dir=desc`,
        `${PATH}?q=kafa&sort=name`,
        `${PATH}?q=kafa&sort=name&page=3`,
      ].sort(),
    );
    for (const link of tableLinks) {
      expect(link, link.href).toMatchObject({ replace: true, scroll: false });
    }
    expect(links.filter((l) => l.href.endsWith("/edit"))).not.toHaveLength(0);
    for (const link of links.filter((l) => l.href.endsWith("/edit"))) {
      expect(link.replace).toBeUndefined();
    }
    // The footer states the range.
    expect(html).toContain("2–2 od 3");
  });

  it("the product toolbar's reset link replaces too", () => {
    render(createElement(ProductsToolbar, { categories: [], filtered: true }));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      href: `${PATH}?sort=name`,
      replace: true,
      scroll: false,
    });
  });
});
