"use client";

/**
 * "Deaktivirajte" confirmation for a category (D14-A3; the pattern of ArchiveProductDialog). It says plainly what
 * deactivating does (decided 05.12.2026, `src/server/domain/categories.ts`): the category and its sub-categories
 * disappear from the tree and the pickers of buyers and suppliers, and it takes no new or moved product — but the
 * products already in it stay visible, orderable and editable. Reversible, still never one click away. The
 * destructive button lives only here (DESIGN.md → Button). The table runs the action; this dialog shows it pending.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function DeactivateCategoryDialog({
  name,
  open,
  onClose,
  onConfirm,
}: {
  /** The category's name; kept by the parent while the dialog closes, so the title does not go empty. */
  name: string;
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const t = useTranslations("adminCategories.deactivateDialog");
  const [pending, setPending] = useState(false);

  async function confirm() {
    if (pending) return;
    setPending(true);
    try {
      await onConfirm();
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent closeLabel={t("cancel")}>
        <DialogHeader>
          <DialogTitle>{t("title", { name })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t("cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => void confirm()}
            disabled={pending}
          >
            {pending ? (
              <>
                <span
                  aria-hidden="true"
                  className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                />
                {t("pending")}
              </>
            ) : (
              t("confirm")
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
