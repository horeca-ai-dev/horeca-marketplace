"use client";

/**
 * Images of a product, on its edit page (D6-A2; matrix: productImage.upload — every supplier member).
 *
 * - Upload: FileDropzone (drag and drop, or the button) → POST /api/products/<id>/images (D6-B0), ONE
 *   FILE AT A TIME. The server gives each image the next free position; two uploads at once would race
 *   for it and one would be refused (409). Each file has its own progress bar and its own error.
 * - Before sending: type (JPEG / PNG / WebP), size (5 MB) and free places (8 per product) are checked
 *   here, so a wrong file fails at once. The server checks again (by the file's first bytes).
 * - Alt text: every upload carries one — the product's name — and each photo is drawn with its stored
 *   alt (images uploaded before this get "<name> — slika N"). There is no field to change it yet.
 * - An image is saved the moment it is uploaded — independent of the form's save button.
 * - Processing: a new image is `pending` until the worker has written its three sizes. While any image
 *   is pending this component POLLS — `router.refresh()` every 2 s re-reads the page through the domain
 *   (no new endpoint, no client fetching layer). The worker is another process and cannot tell the
 *   browser it is done. Polling pauses in a hidden tab and stops after a minute with a note.
 * - Not here: deleting and reordering images — the domain does not have them yet.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  FileDropzone,
  focusDropzoneButton,
} from "@/components/domain/file-dropzone";
import { ProductImage } from "@/components/domain/product-image";
import { ToneBadge } from "@/components/domain/status-badge/tone-badge";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { loadPage } from "@/lib/auth/load-page";
import {
  precheckImage,
  uploadAltText,
  uploadFailureKey,
  uploadProductImage,
  type UploadErrorKey,
} from "@/lib/products/image-upload";
import {
  IMAGE_CONTENT_TYPES,
  MAX_PRODUCT_IMAGES,
} from "@/lib/schemas/product-image";

const POLL_MS = 2000;
/** 30 × 2 s: a resize takes a second or two; after a minute something else is wrong. */
const POLL_MAX_TICKS = 30;

export type ProductImageItem = {
  id: string;
  alt: string | null;
  status: "pending" | "ready" | "failed";
};

type Upload = {
  key: string;
  name: string;
  status: "queued" | "uploading" | "done" | "error";
  /** 0–100 while uploading. */
  progress: number;
  errorKey?: UploadErrorKey;
  /** Set when the server has accepted the file. */
  imageId?: string;
};

export function ProductImages({
  productId,
  productName,
  images,
  readOnly,
}: {
  productId: string;
  productName: string;
  /** In position order; the first is the main image. */
  images: ProductImageItem[];
  readOnly: "archived" | "suspended" | null;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [uploads, setUploads] = useState<Upload[]>([]);
  /** Polling gave up after a minute; `round` restarts it. */
  const [slow, setSlow] = useState(false);
  const [round, setRound] = useState(0);
  const queue = useRef<{ key: string; file: File }[]>([]);
  const running = useRef(false);

  const patch = (key: string, change: Partial<Upload>) =>
    setUploads((all) =>
      all.map((u) => (u.key === key ? { ...u, ...change } : u)),
    );

  // An uploaded file leaves this list once the page shows its image (as "processing").
  const shown = uploads.filter(
    (u) => !(u.status === "done" && images.some((i) => i.id === u.imageId)),
  );
  const inFlight = shown.filter((u) => u.status !== "error").length;
  const free = MAX_PRODUCT_IMAGES - images.length - inFlight;

  /** Uploads the queued files one after another. */
  async function runQueue() {
    if (running.current) return;
    running.current = true;
    for (;;) {
      const next = queue.current.shift();
      if (!next) break;
      patch(next.key, { status: "uploading", progress: 0 });
      const result = await uploadProductImage(
        productId,
        next.file,
        uploadAltText(productName),
        (p) => patch(next.key, { progress: p }),
      );
      if (result.ok) {
        patch(next.key, { status: "done", imageId: result.imageId });
        // Re-read the page: the new image appears, and the next file sees the right count.
        router.refresh();
        continue;
      }
      const failure = uploadFailureKey(result.status, result.body);
      if (failure === "unauthenticated") {
        loadPage("/prijava");
        return;
      }
      patch(next.key, { status: "error", errorKey: failure });
    }
    running.current = false;
  }

  function addFiles(files: File[]) {
    setSlow(false);
    let places = free;
    const added: Upload[] = files.map((file) => {
      const key = crypto.randomUUID();
      const errorKey =
        precheckImage(file) ??
        (places <= 0 ? ("products.images.errors.limit" as const) : null);
      if (errorKey) {
        return { key, name: file.name, status: "error", progress: 0, errorKey };
      }
      places -= 1;
      queue.current.push({ key, file });
      return { key, name: file.name, status: "queued", progress: 0 };
    });
    setUploads((all) => [...all, ...added]);
    void runQueue();
  }

  // Polling while the worker resizes (see the note at the top).
  const processing = images.some((i) => i.status === "pending");
  useEffect(() => {
    if (!processing) return;
    let ticks = 0;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      ticks += 1;
      if (ticks > POLL_MAX_TICKS) {
        window.clearInterval(timer);
        setSlow(true);
        return;
      }
      router.refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [processing, round, router]);

  const full = free <= 0;
  const hint = readOnly
    ? readOnly === "archived"
      ? t("products.images.archived")
      : t("errors.conflict.reason.SUPPLIER_SUSPENDED")
    : full
      ? t("products.images.full", { max: MAX_PRODUCT_IMAGES })
      : t("products.images.limits", { max: MAX_PRODUCT_IMAGES });

  return (
    <section
      aria-labelledby="product-images"
      className="mt-8 flex max-w-3xl flex-col gap-4 border-t border-border pt-8"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="product-images" className="text-xl">
          {t("products.images.heading")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("products.images.count", {
            count: images.length,
            max: MAX_PRODUCT_IMAGES,
          })}
        </p>
      </div>
      <p className="max-w-[70ch] text-sm text-muted-foreground">
        {t("products.images.description")}
      </p>

      {images.length === 0 ? (
        <p className="text-sm">{t("products.images.empty")}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {images.map((image, index) => (
            <li key={image.id} className="flex flex-col gap-2">
              <ProductImage
                imageId={image.status === "ready" ? image.id : null}
                alt={
                  image.alt ??
                  t("products.images.alt", {
                    name: productName,
                    n: index + 1,
                  })
                }
                // Four tiles across the form's 768 px column from `md`; two across the screen below.
                sizes="(min-width: 768px) 180px, 45vw"
                className="w-full"
              />
              <div className="flex min-h-6 flex-wrap items-center gap-2 text-sm">
                <span>
                  {index === 0
                    ? t("products.images.main")
                    : t("products.images.nth", { n: index + 1 })}
                </span>
                {image.status === "pending" ? (
                  <ToneBadge tone="progress">
                    {t("products.images.processing")}
                  </ToneBadge>
                ) : image.status === "failed" ? (
                  <ToneBadge tone="negative">
                    {t("products.images.failed")}
                  </ToneBadge>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {processing && slow ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-md bg-attention-bg p-3 text-sm text-attention-text"
        >
          {t("products.images.slow")}
          <Button
            variant="secondary"
            onClick={() => {
              setSlow(false);
              setRound((n) => n + 1);
              router.refresh();
            }}
          >
            {t("products.images.refresh")}
          </Button>
        </div>
      ) : null}

      <FileDropzone
        accept={IMAGE_CONTENT_TYPES.join(",")}
        disabled={readOnly !== null || full}
        prompt={t("products.images.prompt")}
        buttonLabel={t("products.images.choose")}
        hint={hint}
        onFiles={addFiles}
      />

      {/* Progress and errors, per file. Announced politely as they change. */}
      <ul aria-live="polite" className="flex flex-col gap-2">
        {shown.map((upload) => (
          <li
            key={upload.key}
            className="flex flex-col gap-1 rounded-md border border-border p-3 text-sm"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0 font-medium break-words">
                {upload.name}
              </span>
              {upload.status === "error" ? (
                <Button
                  variant="ghost"
                  size="icon"
                  className="-my-2 shrink-0 text-foreground"
                  aria-label={t("products.images.dismiss", {
                    file: upload.name,
                  })}
                  onClick={(event) => {
                    // This button disappears with its line.
                    focusDropzoneButton(event.currentTarget);
                    setUploads((all) =>
                      all.filter((u) => u.key !== upload.key),
                    );
                  }}
                >
                  <Icon icon={X} />
                </Button>
              ) : null}
            </div>
            {upload.status === "error" && upload.errorKey ? (
              <p className="flex items-start gap-1 text-negative-text">
                <Icon icon={CircleAlert} size={16} className="mt-0.5" />
                {t(upload.errorKey)}
              </p>
            ) : upload.status === "queued" ? (
              <p className="text-muted-foreground">
                {t("products.images.queued")}
              </p>
            ) : upload.status === "done" ? (
              <p className="text-muted-foreground">
                {t("products.images.done")}
              </p>
            ) : (
              <>
                <div
                  role="progressbar"
                  aria-label={t("products.images.progressLabel", {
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
                <p
                  aria-hidden="true"
                  className="text-muted-foreground tabular-nums"
                >
                  {t("products.images.uploading", {
                    percent: upload.progress,
                  })}
                </p>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
