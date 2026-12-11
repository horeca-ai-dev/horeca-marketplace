"use client";

/**
 * "Arhivirajte" confirmation for a product (D6-A1). Archiving hides the product from buyers and locks it
 * against edits until it is restored, so it is never one click away. The destructive button lives only
 * here (DESIGN.md → Button). The table runs the action; this dialog shows it pending.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useLast } from "@/components/domain/use-last";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ProductRow } from "./products-table";

export function ArchiveProductDialog({
  product,
  onClose,
  onConfirm,
}: {
  /** The product to archive; null = the dialog is closed. */
  product: ProductRow | null;
  onClose: () => void;
  onConfirm: (product: ProductRow) => Promise<void>;
}) {
  const t = useTranslations("products.archiveDialog");
  const [pending, setPending] = useState(false);

  async function confirm() {
    if (!product || pending) return;
    setPending(true);
    try {
      await onConfirm(product);
    } finally {
      setPending(false);
    }
  }

  // The name stays in the title while the dialog fades out.
  const shown = useLast(product);
  return (
    <Dialog
      open={product !== null}
      onOpenChange={(open) => !open && !pending && onClose()}
    >
      <DialogContent closeLabel={t("cancel")}>
        <DialogHeader>
          <DialogTitle>{t("title", { name: shown?.name ?? "" })}</DialogTitle>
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
                {t("archiving")}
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
