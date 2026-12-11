/**
 * The form's one primary (solid green) button. While the request runs it is disabled, shows a
 * spinner and a changed label (DESIGN.md → States, "Pending action") — which also stops a second
 * submit.
 */
import { Button } from "@/components/ui/button";

export function SubmitButton({
  pending,
  label,
  pendingLabel,
  quiet = false,
}: {
  pending: boolean;
  label: string;
  pendingLabel: string;
  /**
   * Secondary instead of green — for a form that is on screen together with another view's green button (the
   * company profile's inline edit next to an open location panel): one green per view (DESIGN.md).
   */
  quiet?: boolean;
}) {
  return (
    <Button
      type="submit"
      variant={quiet ? "secondary" : "primary"}
      disabled={pending}
      className="w-full"
    >
      {pending ? (
        <>
          <span
            aria-hidden="true"
            className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
          />
          {pendingLabel}
        </>
      ) : (
        label
      )}
    </Button>
  );
}
