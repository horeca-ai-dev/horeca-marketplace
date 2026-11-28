/**
 * A form field around ANY control (DESIGN.md → Components, "Input, Select, Textarea"): label above,
 * optional help, the control, and the error under it. TextField is this for a plain <input>; use Field
 * for a Select or a Textarea:
 *
 *   <Field id="unit" label="Jedinica mjere" error={…}>
 *     {(control) => <SelectTrigger {...control}>…</SelectTrigger>}
 *   </Field>
 *
 * `control` carries what ties the control to its texts: `id` (the label's target), `aria-invalid` and
 * `aria-describedby` (help + error). The error sits in an always-present `aria-live="polite"` region,
 * so a message that appears on blur is announced.
 */
import type { ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { Icon } from "@/components/ui/icon";
import { Label } from "@/components/ui/label";

export type FieldControlProps = {
  id: string;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
};

export function Field({
  id,
  label,
  help,
  error,
  children,
}: {
  id: string;
  label: string;
  help?: string;
  /** The message to show; undefined = the field is fine. */
  error?: string;
  children: (control: FieldControlProps) => ReactNode;
}) {
  const describedBy = [help && `${id}-help`, error && `${id}-error`]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      {help ? (
        <p id={`${id}-help`} className="text-sm text-muted-foreground">
          {help}
        </p>
      ) : null}
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": describedBy || undefined,
      })}
      <div aria-live="polite">
        {error ? (
          <p
            id={`${id}-error`}
            className="flex items-start gap-1 text-sm text-negative-text"
          >
            <Icon icon={CircleAlert} size={16} className="mt-0.5" />
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
