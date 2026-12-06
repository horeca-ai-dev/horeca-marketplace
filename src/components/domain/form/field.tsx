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
 *
 * REQUIRED MARKER (D16-A2): a required field says „(obavezno)" after its label — as text, so it is in the
 * control's accessible name too; an optional one says „(neobavezno)" in its own label text. A form in which
 * EVERY field is required (login, the password forms, the IBAN) turns the marker off with
 * `requiredMark={false}`: there it would only repeat itself.
 */
import type { ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/icon";
import { Label } from "@/components/ui/label";

/** The label of a field, with the required marker (see the top of the file). */
export function FieldLabel({
  htmlFor,
  label,
  required = false,
}: {
  htmlFor: string;
  label: string;
  required?: boolean;
}) {
  const t = useTranslations("common");
  return (
    <Label htmlFor={htmlFor}>
      {label}
      {required ? (
        <span className="font-normal text-muted-foreground">
          {" "}
          {t("requiredMark")}
        </span>
      ) : null}
    </Label>
  );
}

export type FieldControlProps = {
  id: string;
  "aria-required": true | undefined;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
};

export function Field({
  id,
  label,
  help,
  error,
  required = false,
  children,
}: {
  id: string;
  label: string;
  help?: string;
  /** Marks the label „(obavezno)" and the control `aria-required`. */
  required?: boolean;
  /** The message to show; undefined = the field is fine. */
  error?: string;
  children: (control: FieldControlProps) => ReactNode;
}) {
  const describedBy = [help && `${id}-help`, error && `${id}-error`]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="flex flex-col gap-1">
      <FieldLabel htmlFor={id} label={label} required={required} />
      {help ? (
        <p id={`${id}-help`} className="text-sm text-muted-foreground">
          {help}
        </p>
      ) : null}
      {children({
        id,
        "aria-required": required ? true : undefined,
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
