"use client";

/**
 * The supplier's product table (D6-A1; matrix: product.list, product.setStatus — every supplier member).
 *
 * - The first column is a 32 px thumbnail (D6-A2): the product's photo is content here, not decoration.
 * - Compact rows (supplier screen). Sort and page are URL links (DataTable + table-url.ts); the page
 *   re-reads on every change. Sortable: name, price, status, updated — the keys the domain allow-lists.
 * - A row opens its edit PAGE (`rowHref`), not the side panel: the product form is long (DESIGN.md).
 * - Status changes: the ones the status machine allows (status-actions.ts) — one visible, the rest in
 *   "⋯"; archiving asks first. A suspended supplier gets no actions at all (the page says why).
 * - After a change: a toast and router.refresh(), so the row shows the status the server saved.
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import { DataTable } from "@/components/domain/data-table/data-table";
import { TABLE_LINK } from "@/components/domain/data-table/table-url";
import { EmptyState } from "@/components/domain/empty-state";
import { MoneyText } from "@/components/domain/money-text";
import { ProductImage } from "@/components/domain/product-image";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { rowLink } from "@/components/domain/focus-targets";
import { notify } from "@/components/domain/toaster";
import { focusAfterClose } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { loadPage } from "@/lib/auth/load-page";
import {
  productRowActions,
  productStatusFailure,
} from "@/lib/products/status-actions";
import type { ProductEvent, ProductStatusValue } from "@/lib/schemas/product";
import { setProductStatusAction } from "@/server/actions/products";
import { ArchiveProductDialog } from "./archive-product-dialog";
import { editProductHref, NEW_PRODUCT_HREF } from "./hrefs";
import { useResetFiltersHref } from "./products-toolbar";

export type ProductRow = {
  id: string;
  /** The product's first ready image, or null (none yet, still processing) → the placeholder. */
  thumbnailId: string | null;
  name: string;
  sku: string;
  /** The leaf category's own name (not its path); null if the category is no longer listed. */
  category: string | null;
  basePriceCents: bigint;
  status: ProductStatusValue;
  /** Already formatted on the server (DD.MM.YYYY). */
  updated: string;
};

export function ProductsTable({
  rows,
  readOnly,
  filtered,
  pagination,
}: {
  rows: ProductRow[];
  readOnly: boolean;
  filtered: boolean;
  pagination: { page: number; pageSize: number; total: number };
}) {
  const t = useTranslations();
  const router = useRouter();
  const resetHref = useResetFiltersHref();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [toArchive, setToArchive] = useState<ProductRow | null>(null);

  /** Runs one status change. Errors stay until dismissed (toast). */
  async function change(row: ProductRow, event: ProductEvent) {
    setPendingId(row.id);
    const result = await setProductStatusAction({
      productId: row.id,
      event,
    }).catch(() => undefined);
    setPendingId(null);
    if (result?.data) {
      notify.success(t(`products.done.${event}`, { name: row.name }));
      router.refresh();
      return;
    }
    const failure = productStatusFailure(result);
    if (failure.kind === "unauthenticated") loadPage("/prijava");
    else {
      notify.error(t(failure.key));
      // The row may be out of date (changed in another tab): show what the server has now.
      router.refresh();
    }
  }

  const col = dataTableColumns<ProductRow>();
  const columns = col.columns([
    col.display({
      id: "thumbnail",
      header: () => (
        <span className="sr-only">{t("products.columns.image")}</span>
      ),
      // 32 px in a 40 px row; the smallest size (320) is what `sizes` makes the browser pick. The name
      // is in the next cell, so the photo itself needs no text (alt="").
      cell: ({ row }) => (
        <ProductImage
          imageId={row.original.thumbnailId}
          alt=""
          sizes="32px"
          iconSize={16}
          className="size-8"
        />
      ),
      meta: { mobile: "hidden" },
    }),
    col.accessor("name", {
      header: t("products.columns.name"),
      cell: ({ row }) => (
        <span className="flex flex-col">
          <span>{row.original.name}</span>
          <span className="text-xs font-normal text-muted-foreground">
            {t("products.sku", { sku: row.original.sku })}
          </span>
        </span>
      ),
      meta: { mobile: "title", sortKey: "name" },
    }),
    col.accessor("category", {
      header: t("products.columns.category"),
      cell: ({ getValue }) => getValue() ?? "—",
      // Goes after "updated" when the table narrows: still shown at 1280 px next to the sidebar.
      meta: { mobile: "hidden", priority: "medium" },
    }),
    col.accessor("basePriceCents", {
      header: t("products.columns.price"),
      cell: ({ getValue }) => <MoneyText cents={getValue()} tabular />,
      meta: { align: "end", mobile: "meta", sortKey: "basePriceCents" },
    }),
    col.accessor("status", {
      header: t("products.columns.status"),
      cell: ({ getValue }) => (
        <StatusBadge entity="product" status={getValue()} />
      ),
      meta: { mobile: "meta", sortKey: "status" },
    }),
    col.accessor("updated", {
      header: t("products.columns.updated"),
      meta: {
        align: "end",
        mobile: "hidden",
        sortKey: "updatedAt",
        priority: "low",
      },
    }),
  ]);

  const empty = filtered ? (
    <EmptyState
      message={t("products.empty.noResults")}
      action={
        <Button asChild variant="secondary">
          <Link href={resetHref} {...TABLE_LINK}>
            {t("products.filters.reset")}
          </Link>
        </Button>
      }
    />
  ) : readOnly ? (
    <EmptyState message={t("products.empty.suspended")} />
  ) : (
    <EmptyState
      message={t("products.empty.none")}
      action={
        <Button asChild>
          <Link href={NEW_PRODUCT_HREF}>{t("products.empty.noneAction")}</Link>
        </Button>
      }
    />
  );

  return (
    <>
      <DataTable
        caption={t("products.caption")}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => `${row.name} (${row.sku})`}
        density="compact"
        rowHref={(row) => editProductHref(row.id)}
        rowAction={
          readOnly
            ? undefined
            : (row) => {
                const { visible } = productRowActions(row.status);
                if (!visible) return null;
                const pending = pendingId === row.id;
                return (
                  <Button
                    variant="ghost"
                    disabled={pendingId !== null}
                    onClick={() => void change(row, visible)}
                  >
                    {pending ? (
                      <>
                        <span
                          aria-hidden="true"
                          className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                        />
                        {t("products.saving")}
                      </>
                    ) : (
                      t(`products.events.${visible}`)
                    )}
                  </Button>
                );
              }
        }
        rowMenu={
          readOnly
            ? undefined
            : (row) => {
                const { menu } = productRowActions(row.status);
                if (menu.length === 0) return null;
                return menu.map((event) => (
                  <DropdownMenuItem
                    key={event}
                    disabled={pendingId !== null}
                    onSelect={() =>
                      event === "archive"
                        ? setToArchive(row)
                        : void change(row, event)
                    }
                  >
                    {t(`products.events.${event}`)}
                  </DropdownMenuItem>
                ));
              }
        }
        empty={empty}
        pagination={pagination}
      />
      <ArchiveProductDialog
        product={toArchive}
        onClose={() => setToArchive(null)}
        onConfirm={async (row) => {
          // Failed or not, the dialog closes: an error stays on screen as a toast.
          await change(row, "archive");
          // An archived row may have no menu left: focus goes to the row's link.
          focusAfterClose(() => rowLink(row.id));
          setToArchive(null);
        }}
      />
    </>
  );
}
