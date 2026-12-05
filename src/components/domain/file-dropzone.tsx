"use client";

/**
 * FileDropzone (DESIGN.md → Components): choose files by dragging them onto the area OR with the button.
 * Used for product images (D6-A2) and, later, the CSV import.
 *
 * Accessibility: the button is a real <button> that opens the browser's file dialog — the whole
 * component works with the keyboard and a screen reader without drag and drop. The drop area itself
 * is not focusable (there is nothing to do on it with a keyboard). `hint` states the limits and is
 * tied to the button with `aria-describedby`.
 *
 * It only HANDS OVER the chosen files (`onFiles`); checking and uploading them is the caller's job.
 * `accept` filters the file dialog — a dropped file is not filtered by the browser, so the caller must
 * check types anyway. When disabled, pass the reason as `hint` (DESIGN.md: disabled + a text reason).
 */
import { useId, useRef, useState, type DragEvent } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

/**
 * Moves keyboard focus to the "choose" button of the dropzone in the same <section> as `from`. For a
 * control that removes itself (an upload's "dismiss" button): focus must land somewhere (WCAG 2.4.3).
 * A disabled button cannot take focus — then nothing happens.
 */
export function focusDropzoneButton(from: Element) {
  from
    .closest("section")
    ?.querySelector<HTMLElement>('[data-slot="file-dropzone"] button')
    ?.focus();
}

export function FileDropzone({
  accept,
  multiple = true,
  disabled = false,
  prompt,
  buttonLabel,
  hint,
  onFiles,
}: {
  /** As for <input accept>: "image/jpeg,image/png,image/webp". */
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  /** "Prevucite slike ovdje ili ih izaberite sa uređaja." */
  prompt: string;
  buttonLabel: string;
  /** The limits — or, when disabled, why. */
  hint: string;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [over, setOver] = useState(false);

  const hasFiles = (event: DragEvent) =>
    event.dataTransfer.types.includes("Files");

  function onDrop(event: DragEvent) {
    if (!hasFiles(event)) return;
    // Without this the browser would open the dropped file instead.
    event.preventDefault();
    setOver(false);
    if (disabled) return;
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) onFiles(multiple ? files : files.slice(0, 1));
  }

  return (
    <div
      data-slot="file-dropzone"
      data-over={over || undefined}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cn(
        "flex flex-col items-center gap-3 rounded-md border border-dashed border-input bg-surface p-6 text-center transition-colors",
        over && "border-primary bg-selected",
      )}
    >
      <Icon icon={Upload} size={24} className="text-muted-foreground" />
      <p className={cn("text-sm", disabled && "opacity-50")}>{prompt}</p>
      <Button
        type="button"
        variant="secondary"
        disabled={disabled}
        aria-describedby={hintId}
        onClick={() => input.current?.click()}
      >
        {buttonLabel}
      </Button>
      <p id={hintId} className="max-w-[60ch] text-sm text-muted-foreground">
        {hint}
      </p>
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        // Reached through the button above; the input itself stays out of the tab order.
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          // Empty the input, so choosing the same file again fires `change` again.
          event.target.value = "";
          if (files.length > 0) onFiles(files);
        }}
      />
    </div>
  );
}
