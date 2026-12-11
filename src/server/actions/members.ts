"use server";
/**
 * Server Actions of the members page (S7, S7-B1, ADR 020; matrix: member.invite, member.cancelInvitation). The
 * services are `src/server/domain/members.ts`, the contract `src/lib/schemas/member.ts`.
 *
 * Writes only. The page reads `listMembers` in its Server Component (inside `withTx(actor)`, rule 4).
 *
 * Errors reach the client as `{ serverError: { code, message, fieldErrors? } }` (safe-action.ts): FORBIDDEN for a
 * member (only the owner invites and cancels); CONFLICT with reason EMAIL_TAKEN or MEMBER_ALREADY_ACTIVE; VALIDATION
 * with `fieldErrors` (`name`, `email`); NOT_FOUND for a user of another company.
 */
import {
  cancelInvitationSchema,
  inviteMemberSchema,
} from "@/lib/schemas/member";
import { actorAction } from "@/server/actions/safe-action";
import { withTx } from "@/server/db/tx";
import { cancelInvitation, inviteMember } from "@/server/domain/members";

/** The owner invites a person; answers the set-password link ONCE (`InvitedMember`). */
export const inviteMemberAction = actorAction
  .inputSchema(inviteMemberSchema)
  .action(({ ctx, parsedInput }) =>
    withTx(ctx.actor, (tx) => inviteMember(tx, ctx.actor, parsedInput)),
  );

/** The owner withdraws an invitation that is not accepted yet. */
export const cancelInvitationAction = actorAction
  .inputSchema(cancelInvitationSchema)
  .action(async ({ ctx, parsedInput }) => {
    await withTx(ctx.actor, (tx) =>
      cancelInvitation(tx, ctx.actor, parsedInput),
    );
    return { cancelled: true as const };
  });
