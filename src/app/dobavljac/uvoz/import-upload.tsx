"use client";

/**
 * "Novi uvoz" (D8-B5; matrix: csvImport.upload — every supplier member): category → template → file.
 *
 * - The category decides the template's columns and is sent with the file. It is local state, not the URL: it only
 *   matters for the next upload, and a reload with an import running shows the report instead.
 * - The template is a route handler's file (GET /api/csv-templates/<categoryId>): a plain download link.
 * - The file goes up as soon as it is chosen (no second button: the one primary action of this view is
 *   "Uvezite N ispravnih redova" in the report). Checked here first (name, size), then by the server.
 * - Blocked, with the reason as the dropzone's hint: no category yet, an import already active (the database allows
 *   one), or a suspended supplier.
 * - Success: a toast, and the page re-reads itself — the new import appears as the latest, and polls from there.
 */
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  FileDropzone,
  focusDropzoneButton,
} from "@/components/domain/file-dropzone";
import { Field } from "@/components/domain/form/field";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { loadPage } from "@/lib/auth/load-page";
import {
  csvUploadFailureKey,
  MAX_CSV_MB,
  precheckCsv,
  uploadCsvImport,
  type CsvUploadErrorKey,
} from "@/lib/csv-import/upload";
import { MAX_CSV_ROWS } from "@/lib/schemas/csv-import";

/** The id of the block's heading: the empty history's "Pokrenite prvi uvoz" links to it (imports-table.tsx). */
export const NEW_IMPORT_ID = "import-new";

type Upload =
  | { name: string; status: "uploading"; progress: number }
  | { name: string; status: "error"; errorKey: CsvUploadErrorKey };

export function ImportUpload({
  categories,
  blocked,
}: {
  /** Leaf categories (the only ones that take products), with their readable path. */
  categories: { id: string; label: string }[];
  /** Why no file may be uploaded now; null = it may. */
  blocked: "active" | "suspended" | null;
}) {
  const t = useTranslations();
  const router = useRouter();
  const fieldId = useId();
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [upload, setUpload] = useState<Upload | null>(null);

  const uploading = upload?.status === "uploading";

  async function send(file: File) {
    if (!categoryId) return;
    const precheck = precheckCsv(file);
    if (precheck) {
      setUpload({ name: file.name, status: "error", errorKey: precheck });
      return;
    }
    setUpload({ name: file.name, status: "uploading", progress: 0 });
    const result = await uploadCsvImport(file, categoryId, (progress) =>
      setUpload({ name: file.name, status: "uploading", progress }),
    );
    if (result.ok) {
      setUpload(null);
      notify.success(t("imports.new.uploaded", { file: file.name }));
      router.refresh();
      return;
    }
    const failure = csvUploadFailureKey(result.status, result.body);
    if (failure === "unauthenticated") {
      loadPage("/prijava");
      return;
    }
    setUpload({ name: file.name, status: "error", errorKey: failure });
    // A 409 means the page is out of date (an import started in another tab, a suspension): show what is true now.
    if (result.status === 409) router.refresh();
  }

  const hint =
    blocked === "suspended"
      ? t("errors.conflict.reason.SUPPLIER_SUSPENDED")
      : blocked === "active"
        ? t("imports.new.busy")
        : !categoryId
          ? t("imports.new.needCategory")
          : t("imports.new.limits", { mb: MAX_CSV_MB, rows: MAX_CSV_ROWS });

  return (
    <section
      aria-labelledby={NEW_IMPORT_ID}
      className="flex max-w-3xl flex-col gap-4"
    >
      {/* tabIndex -1: the target of an in-page link takes the focus; scroll-mt keeps it clear of the top edge. */}
      <h2 id={NEW_IMPORT_ID} tabIndex={-1} className="scroll-mt-4 text-xl">
        {t("imports.new.heading")}
      </h2>
      <p className="max-w-[70ch] text-sm text-muted-foreground">
        {t("imports.new.steps")}
      </p>

      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1 basis-80">
          <Field
            id={fieldId}
            label={t("imports.new.category.label")}
            help={t("imports.new.category.help")}
          >
            {(control) => (
              <Select
                // undefined shows the placeholder ("" is not an item value Radix allows).
                value={categoryId ?? undefined}
                onValueChange={(id) => {
                  setCategoryId(id);
                  setUpload(null);
                }}
                disabled={blocked !== null || uploading}
              >
                <SelectTrigger {...control}>
                  <SelectValue
                    placeholder={t("imports.new.category.placeholder")}
                  />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
        </div>
        {categoryId ? (
          <Button asChild variant="secondary">
            {/* A route handler's file: a plain download, not a client-side navigation. */}
            <a
              href={`/api/csv-templates/${encodeURIComponent(categoryId)}`}
              download
            >
              {t("imports.new.template")}
            </a>
          </Button>
        ) : (
          // Same place and size before a category is chosen; the line under the row says why (D16-A2).
          <>
            <Button
              variant="secondary"
              disabled
              aria-describedby={`${fieldId}-template-reason`}
            >
              {t("imports.new.template")}
            </Button>
            <p
              id={`${fieldId}-template-reason`}
              className="-mt-2 basis-full text-sm text-muted-foreground"
            >
              {t("imports.new.templateNeedsCategory")}
            </p>
          </>
        )}
      </div>

      <FileDropzone
        accept=".csv,text/csv"
        multiple={false}
        disabled={blocked !== null || !categoryId || uploading}
        prompt={t("imports.new.prompt")}
        buttonLabel={t("imports.new.choose")}
        hint={hint}
        onFiles={(files) => {
          const [file] = files;
          if (file) void send(file);
        }}
      />

      {/* Progress or the error of the one file. Announced politely as it changes. */}
      <div aria-live="polite">
        {upload ? (
          <div className="flex flex-col gap-1 rounded-md border border-border p-3 text-sm">
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0 font-medium break-words">
                {upload.name}
              </span>
              {upload.status === "error" ? (
                <Button
                  variant="ghost"
                  size="icon"
                  className="-my-2 shrink-0 text-foreground"
                  aria-label={t("imports.new.dismiss", { file: upload.name })}
                  onClick={(event) => {
                    // This button disappears with its line.
                    focusDropzoneButton(event.currentTarget);
                    setUpload(null);
                  }}
                >
                  <Icon icon={X} />
                </Button>
              ) : null}
            </div>
            {upload.status === "error" ? (
              <p className="flex items-start gap-1 text-negative-text">
                <Icon icon={CircleAlert} size={16} className="mt-0.5" />
                {t(upload.errorKey, { mb: MAX_CSV_MB })}
              </p>
            ) : (
              <>
                <div
                  role="progressbar"
                  aria-label={t("imports.new.progressLabel", {
                    file: upload.name,
                  })}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={upload.progress}
                  className="h-1.5 overflow-hidden rounded-full bg-well"
                >
                  {/* The one inline style: a width that changes with every progress event. */}
                  <div
                    className="h-full bg-primary"
                    style={{ width: `${upload.progress}%` }}
                  />
                </div>
                {/* Not read out: in the live region every progress event would repeat it; the progressbar has the value. */}
                <p aria-hidden="true" className="text-muted-foreground">
                  {t("imports.new.uploading", { percent: upload.progress })}
                </p>
              </>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
}
