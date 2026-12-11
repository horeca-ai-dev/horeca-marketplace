"use client";

/**
 * The admin's category tree (D14-A3; matrix: category.create / .update / .deactivate / .reactivate — the platform
 * only): one framed, compact table in tree order, sub-categories indented under their parent.
 *
 * - The state is always text (DESIGN.md → Badges): "Aktivna", "Neaktivna" (the category's own flag) or "Sakrivena —
 *   nadređena kategorija je neaktivna" (active itself, hidden with a category above it). Nothing is hover-only.
 * - Every action is in the row's "⋯" menu, whose accessible name carries the category: "Dodajte potkategoriju"
 *   (only where the tree allows one — `canAddChild`), "Preimenujte", and "Deaktivirajte" or "Aktivirajte".
 * - Add and rename open the one-field dialog; its submit is the view's one green button, so "Dodajte kategoriju" in
 *   the header is secondary. It stays there when the tree is empty, and the empty state repeats it as the next
 *   step: that second button is gone once the first category exists, so it hands the focus to the header's button
 *   before the dialog opens — the dialog gives the focus back to what had it.
 * - Deactivate asks first (DeactivateCategoryDialog); reactivate is one click.
 * - After every change the page is read again (`router.refresh()`): the tree on screen is always the stored one.
 *   A failed (de)activation is a toast, and the tree is read again too — it may be out of date (another tab).
 */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import { DataTable } from "@/components/domain/data-table/data-table";
import { EmptyState } from "@/components/domain/empty-state";
import { PageHeader } from "@/components/domain/shell/page-header";
import { ToneBadge } from "@/components/domain/status-badge/tone-badge";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { loadPage } from "@/lib/auth/load-page";
import { cn } from "@/lib/utils";
import { mapCategoryActionError } from "@/lib/categories/category-form";
import type {
  CategoryState,
  CategoryTableRow,
} from "@/lib/categories/tree-rows";
import {
  deactivateCategoryAction,
  reactivateCategoryAction,
} from "@/server/actions/categories";
import {
  CategoryNameDialog,
  type CategoryNameTarget,
} from "./category-name-dialog";
import { DeactivateCategoryDialog } from "./deactivate-category-dialog";

/** 24 px per level; written out in full so Tailwind generates the classes. */
const INDENT: Record<number, string> = { 1: "", 2: "pl-6", 3: "pl-12" };

const STATE_TONE = {
  active: "positive",
  inactive: "neutral",
  hidden: "neutral",
} as const satisfies Record<CategoryState, string>;

export function CategoriesTree({ rows }: { rows: CategoryTableRow[] }) {
  const t = useTranslations();
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  // The targets stay set while their dialog closes, so its texts do not go empty during the closing motion.
  const [nameTarget, setNameTarget] = useState<CategoryNameTarget | null>(null);
  const [nameOpen, setNameOpen] = useState(false);
  const [nameKey, setNameKey] = useState(0);
  const [toDeactivate, setToDeactivate] = useState<CategoryTableRow | null>(
    null,
  );
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);

  function openName(target: CategoryNameTarget) {
    setNameTarget(target);
    // A new key = a new dialog: the field starts from the stored name, without an old error.
    setNameKey((key) => key + 1);
    setNameOpen(true);
  }

  /** Deactivates or reactivates one category. Errors stay until dismissed (toast). */
  async function setActive(row: CategoryTableRow, isActive: boolean) {
    setPendingId(row.id);
    const action = isActive
      ? reactivateCategoryAction
      : deactivateCategoryAction;
    const result = await action({ categoryId: row.id }).catch(() => undefined);
    setPendingId(null);
    if (result?.data) {
      notify.success(
        t(
          isActive
            ? "adminCategories.done.reactivated"
            : "adminCategories.done.deactivated",
          { name: row.name },
        ),
      );
      router.refresh();
      return;
    }
    const failure = mapCategoryActionError(result);
    if (failure.kind === "unauthenticated") {
      loadPage("/prijava");
      return;
    }
    notify.error(t(failure.key));
    router.refresh();
  }

  const col = dataTableColumns<CategoryTableRow>();
  const columns = col.columns([
    col.accessor("name", {
      header: t("adminCategories.columns.name"),
      cell: ({ row }) => (
        // block: a name that wraps keeps its indentation on the second line too.
        <span className={cn("block", INDENT[row.original.depth])}>
          {row.original.name}
          {/* The indentation is visual only: say the level too. */}
          <span className="sr-only">
            {", "}
            {t("adminCategories.level", { depth: row.original.depth })}
          </span>
        </span>
      ),
      meta: { mobile: "title" },
    }),
    col.accessor("state", {
      header: t("adminCategories.columns.status"),
      cell: ({ row }) =>
        pendingId === row.original.id ? (
          <span role="status" className="text-sm text-muted-foreground">
            {t("adminCategories.saving")}
          </span>
        ) : (
          <ToneBadge
            tone={STATE_TONE[row.original.state]}
            className="h-auto min-h-6 py-0.5 whitespace-normal"
          >
            {t(`adminCategories.state.${row.original.state}`)}
          </ToneBadge>
        ),
      meta: { mobile: "meta" },
    }),
  ]);

  return (
    <>
      <PageHeader
        title={t("nav.admin.categories")}
        description={t("adminCategories.description")}
        action={
          <Button
            ref={addButton}
            type="button"
            onClick={() => openName({ mode: "create", parent: null })}
          >
            {t("adminCategories.add")}
          </Button>
        }
      />
      <DataTable
        caption={t("adminCategories.caption")}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        rowLabel={(row) => row.name}
        rowMenu={(row) => {
          const ref = { id: row.id, name: row.name };
          const disabled = pendingId !== null;
          return (
            <>
              {row.canAddChild ? (
                <DropdownMenuItem
                  disabled={disabled}
                  onSelect={() => openName({ mode: "create", parent: ref })}
                >
                  {t("adminCategories.actions.addChild")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                disabled={disabled}
                onSelect={() => openName({ mode: "rename", category: ref })}
              >
                {t("adminCategories.actions.rename")}
              </DropdownMenuItem>
              {row.isActive ? (
                <DropdownMenuItem
                  disabled={disabled}
                  onSelect={() => {
                    setToDeactivate(row);
                    setDeactivateOpen(true);
                  }}
                >
                  {t("adminCategories.actions.deactivate")}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  disabled={disabled}
                  onSelect={() => void setActive(row, true)}
                >
                  {t("adminCategories.actions.reactivate")}
                </DropdownMenuItem>
              )}
            </>
          );
        }}
        empty={
          <EmptyState
            message={t("adminCategories.empty")}
            action={
              <Button
                type="button"
                onClick={() => {
                  // This button disappears with the empty state: the focus returns to the header's one.
                  addButton.current?.focus();
                  openName({ mode: "create", parent: null });
                }}
              >
                {t("adminCategories.add")}
              </Button>
            }
          />
        }
      />
      {nameTarget ? (
        <CategoryNameDialog
          key={nameKey}
          target={nameTarget}
          open={nameOpen}
          onOpenChange={setNameOpen}
          onSaved={(target, name) => {
            setNameOpen(false);
            notify.success(
              t(
                target.mode === "rename"
                  ? "adminCategories.done.renamed"
                  : "adminCategories.done.created",
                { name },
              ),
            );
            router.refresh();
          }}
        />
      ) : null}
      <DeactivateCategoryDialog
        name={toDeactivate?.name ?? ""}
        open={deactivateOpen}
        onClose={() => setDeactivateOpen(false)}
        onConfirm={async () => {
          // Failed or not, the dialog closes: an error stays on screen as a toast.
          if (toDeactivate) await setActive(toDeactivate, false);
          setDeactivateOpen(false);
        }}
      />
    </>
  );
}
