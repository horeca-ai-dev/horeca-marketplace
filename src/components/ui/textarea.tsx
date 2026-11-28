/**
 * Textarea (shadcn/ui source, rewritten onto our tokens — DESIGN.md → Components): the multi-line Input.
 * Same border, radius and invalid state as Input; at least three lines high, resizable downwards only
 * (a wider box would break the form's column).
 *
 * Use it through Field (src/components/domain/form), which adds the label, help and error.
 */
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "min-h-24 w-full min-w-0 resize-y rounded-md border border-input bg-background px-3 py-2 text-base text-foreground transition-colors disabled:opacity-50 aria-invalid:border-negative-text",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
