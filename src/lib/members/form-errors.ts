/**
 * The members page (S7-A1): what went wrong → which field and which catalogue message. Pure, no React.
 *
 * The invite dialog and the cancel dialog call these with a classified failure of `inviteMemberAction` /
 * `cancelInvitationAction` (src/server/actions/members.ts). The server's messages are English; users read the
 * catalogue's Montenegrin text, so only keys leave this file (each checked against messages/ by the compiler).
 */
import type { HandledFailure } from "@/lib/actions/classify";
import { fieldErrorKey, TAKEN } from "@/lib/auth/form-errors";

export const MEMBER_FIELDS = ["name", "email"] as const;
export type MemberField = (typeof MEMBER_FIELDS)[number];

export type MemberFieldErrorKey =
  ReturnType<typeof fieldErrorKey> | "members.errors.emailTaken";

/**
 * The message under a field. The name and e-mail rules are the registration form's; only "taken" has its own text —
 * registration's says "Prijavite se", which is wrong for somebody else's address.
 */
export function memberFieldErrorKey(
  name: MemberField,
  value: unknown,
  type?: string,
): MemberFieldErrorKey {
  if (name === "email" && type === TAKEN) return "members.errors.emailTaken";
  return fieldErrorKey(name, value);
}

export type MemberFormErrorKey =
  | `members.errors.${"validation" | "ownerOnly" | "notFound" | "generic"}`
  | "errors.conflict.message"
  | "errors.conflict.reason.MEMBER_ALREADY_ACTIVE";

export type MemberFailure = {
  /** The message for the dialog (or a toast); null = the failure is shown on a field (EMAIL_TAKEN). */
  key: MemberFormErrorKey | null;
  /** The list on screen is out of date (the row is gone, or the person accepted): close and read the page again. */
  stale: boolean;
};

/** One failure → what the dialog does. Every code is a case: a new one fails lint. */
export function memberFailure(failure: HandledFailure): MemberFailure {
  switch (failure.code) {
    case "VALIDATION":
      return { key: "members.errors.validation", stale: false };
    // The page offers the buttons to the owner only; a 403 means the role changed meanwhile.
    case "FORBIDDEN":
      return { key: "members.errors.ownerOnly", stale: false };
    // Somebody else cancelled the invitation already.
    case "NOT_FOUND":
      return { key: "members.errors.notFound", stale: true };
    case "CONFLICT":
      switch (failure.reason) {
        case "EMAIL_TAKEN":
          return { key: null, stale: false };
        case "MEMBER_ALREADY_ACTIVE":
          return {
            key: "errors.conflict.reason.MEMBER_ALREADY_ACTIVE",
            stale: true,
          };
        default:
          return { key: "errors.conflict.message", stale: false };
      }
    // No answer (network), or an unexpected server error.
    case "NETWORK":
    case "INTERNAL":
      return { key: "members.errors.generic", stale: false };
  }
}
