/**
 * Contract of S7 (S7-B1, ADR 020): the members of one's own company and invitations, for the "Članovi" page (S7-A1).
 *
 * An invitation works like the owner account the admin creates for a new supplier (`createSupplier`): the owner of the
 * company names a person (name + e-mail); the person gets a user WITHOUT a password and a `member` row in the company
 * (role `member`), and a set-password link valid SET_PASSWORD_LINK_DAYS days, by e-mail (Mailpit) and shown ONCE to
 * the owner. **Accepting = setting the password** on Better Auth's existing reset page; after that the person logs in
 * and is in the company. Not through Better Auth's own invitation endpoints: those need the invited person to have
 * an account already, and an account comes to exist here only with a new company (buyer registration).
 *
 * One person = one company: an e-mail that already has an account answers 409 `EMAIL_TAKEN`. Removing an active member
 * is not built (README → Known limitations). Validation messages are English: the screen shows its own Montenegrin
 * text per field.
 */
import { z } from "zod";
import { SET_PASSWORD_LINK_DAYS } from "./supplier";

export { SET_PASSWORD_LINK_DAYS };

/** The owner invites one person into its own company (role `member`). */
export const inviteMemberSchema = z.strictObject({
  name: z.string().trim().min(2).max(100),
  email: z.email().max(254),
});
export type InviteMemberInput = z.input<typeof inviteMemberSchema>;

/**
 * The owner withdraws an invitation that is not accepted yet (`invited` or `expired`): the user without a password,
 * its membership and its set-password link are deleted. An `active` member → 409 MEMBER_ALREADY_ACTIVE.
 */
export const cancelInvitationSchema = z.strictObject({
  userId: z.string().min(1).max(64),
});
export type CancelInvitationInput = z.input<typeof cancelInvitationSchema>;

export const MEMBER_ROLES = ["owner", "member"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

/**
 * `active` = has set a password (can log in) · `invited` = no password yet, the link still valid · `expired` = no
 * password and the link has expired (cancel it and invite again).
 */
export type MemberState = "active" | "invited" | "expired";

/** One row of the members page. Owners first, then by name. */
export type MemberView = {
  userId: string;
  name: string;
  email: string;
  role: MemberRole;
  state: MemberState;
  /** When the person was added (= invited, for `invited` / `expired`). */
  addedAt: string;
  /** Until when the set-password link is valid — `null` for an `active` member. */
  linkExpiresAt: string | null;
  /** The row of the person looking at the page (the owner cannot cancel itself). */
  isYou: boolean;
};

/** The answer to an invitation. Show `setPasswordUrl` ONCE, to the owner: whoever has it can set the password. */
export type InvitedMember = {
  userId: string;
  setPasswordUrl: string;
  setPasswordExpiresAt: string;
};
