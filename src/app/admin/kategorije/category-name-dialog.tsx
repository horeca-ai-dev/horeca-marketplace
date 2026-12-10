"use client";

/**
 * The one-field dialog of the category screen (D14-A3): a new root category, a new sub-category, or a new name.
 * Built on LedgerDialog as it is (one submit at a time, cannot be closed while the action runs, its submit is the
 * view's one green button) — follow-up: LedgerDialog → a shared FormDialog.
 *
 * The parent mounts it with a new `key` at every opening, so it always starts from the stored name (or empty) and
 * without an old error.
 *
 * Failures (`mapCategoryActionError`): a name that is taken is shown at the field; everything else above the
 * buttons — a parent that has products (409 CATEGORY_HAS_PRODUCTS: the screen cannot know it in advance), a parent
 * deactivated meanwhile, a fourth level, a category that is gone. When the tree on the page is out of date it is
 * read again and the dialog stays open with the message.
 */
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { TextField } from "@/components/domain/form/text-field";
import { LedgerDialog } from "@/components/domain/ledger/ledger-dialog";
import { loadPage } from "@/lib/auth/load-page";
import {
  mapCategoryActionError,
  parseCategoryName,
  type CategoryErrorKey,
  type CategoryNameError,
} from "@/lib/categories/category-form";
import { CATEGORY_NAME_MAX } from "@/lib/schemas/category";
import {
  createCategoryAction,
  renameCategoryAction,
} from "@/server/actions/categories";

type CategoryRef = { id: string; name: string };

export type CategoryNameTarget =
  /** `parent: null` = a root category. */
  | { mode: "create"; parent: CategoryRef | null }
  | { mode: "rename"; category: CategoryRef };

export function CategoryNameDialog({
  target,
  open,
  onOpenChange,
  onSaved,
}: {
  target: CategoryNameTarget;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The action succeeded: the saved name, for the parent's toast. */
  onSaved: (target: CategoryNameTarget, name: string) => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const fieldId = useId();
  const [text, setText] = useState(
    target.mode === "rename" ? target.category.name : "",
  );
  const [fieldError, setFieldError] = useState<
    CategoryNameError | "taken" | null
  >(null);
  const [formError, setFormError] = useState<CategoryErrorKey | null>(null);

  const copy =
    target.mode === "rename"
      ? {
          title: t("adminCategories.nameDialog.rename.title"),
          description: t("adminCategories.nameDialog.rename.description", {
            name: target.category.name,
          }),
          submit: t("adminCategories.nameDialog.rename.submit"),
        }
      : target.parent
        ? {
            title: t("adminCategories.nameDialog.createChild.title"),
            description: t(
              "adminCategories.nameDialog.createChild.description",
              { parent: target.parent.name },
            ),
            submit: t("adminCategories.nameDialog.createChild.submit"),
          }
        : {
            title: t("adminCategories.nameDialog.createRoot.title"),
            description: t("adminCategories.nameDialog.createRoot.description"),
            submit: t("adminCategories.nameDialog.createRoot.submit"),
          };

  async function submit() {
    setFormError(null);
    const parsed = parseCategoryName(text);
    if (!parsed.ok) {
      setFieldError(parsed.error);
      return;
    }
    setFieldError(null);
    // The same name again: nothing to save, and not a "name taken" either.
    if (target.mode === "rename" && parsed.name === target.category.name) {
      onOpenChange(false);
      return;
    }
    const result = await (
      target.mode === "rename"
        ? renameCategoryAction({
            categoryId: target.category.id,
            name: parsed.name,
          })
        : createCategoryAction({
            parentId: target.parent?.id ?? null,
            name: parsed.name,
          })
    ).catch(() => undefined);
    if (result?.data) {
      onSaved(target, result.data.name);
      return;
    }
    const failure = mapCategoryActionError(result);
    if (failure.kind === "unauthenticated") {
      loadPage("/prijava");
      return;
    }
    if (failure.field === "name") setFieldError("taken");
    else setFormError(failure.key);
    if (failure.stale) router.refresh();
  }

  return (
    <LedgerDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title}
      description={copy.description}
      error={formError ? t(formError) : undefined}
      submitLabel={copy.submit}
      pendingLabel={t("adminCategories.saving")}
      onSubmit={submit}
    >
      {(pending) => (
        <TextField
          id={fieldId}
          label={t("adminCategories.fields.name.label")}
          help={t("adminCategories.fields.name.help")}
          error={
            fieldError === null
              ? undefined
              : fieldError === "taken"
                ? t("errors.conflict.reason.CATEGORY_NAME_TAKEN")
                : t(`adminCategories.fields.name.${fieldError}`)
          }
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={CATEGORY_NAME_MAX}
          autoComplete="off"
          disabled={pending}
        />
      )}
    </LedgerDialog>
  );
}
