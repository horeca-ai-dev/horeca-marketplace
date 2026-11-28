/**
 * The `email.send` processor (D6-B3). The payload is `{ template, id }` — an id and nothing else (rule 11); who gets
 * the e-mail, what it says and the link in it are all read from the database here, in the worker.
 *
 * password-reset (`id` = the user's id):
 *   Better Auth has already written the token into its `verification` table (identifier `reset-password:<token>`,
 *   value = the user id, valid for one hour) before our `sendResetPassword` ran in the web app. That callback only
 *   enqueues this job, so the token never travels through the queue, and the web app never talks to SMTP — a request
 *   for an existing account takes no longer than one for an unknown address because of mail. Here we read the user
 *   and their newest unexpired token, build the same link Better Auth would have built, and send.
 *
 *   Nothing to send (user gone, token expired or already used) ends the job quietly: a payload is untrusted, and a
 *   forged one can only make us mail a user a link to THEIR OWN valid reset request.
 *
 * Sending twice (a retry after the SMTP server answered but the worker crashed) gives the same mail twice — accepted.
 * Other templates are not built yet (order e-mails come with the order tasks); they are logged, not sent.
 */
import { and, desc, eq, gt, like } from "drizzle-orm";
import { env } from "@/env.core";
import { user, verification } from "@/server/db/schema";
import { withSystemTx } from "@/server/db/tx";
import { sendEmail } from "@/server/email/send";
import { renderPasswordReset } from "@/server/email/templates/password-reset";
import { getLogger } from "@/server/logger";
import type { Payload } from "./queues";

const log = getLogger("email");

/** Better Auth's `verification.identifier` for a reset token (node_modules/better-auth … routes/password). */
const RESET_IDENTIFIER_PREFIX = "reset-password:";
/** Where the link lands after Better Auth checked the token; the same `redirectTo` as forgot-password-form.tsx. */
const RESET_CALLBACK_PATH = "/reset-password";

export async function processEmailSend(
  data: Payload<"email.send">,
): Promise<void> {
  if (data.template === "password-reset") {
    await sendPasswordReset(data.id);
    return;
  }
  log.info(
    { template: data.template, id: data.id },
    "email template is not built yet; nothing sent",
  );
}

/** The link in the e-mail: Better Auth's own `/reset-password/<token>` route, which then redirects to our page. */
export function passwordResetLink(token: string): string {
  const url = new URL(
    `/api/auth/reset-password/${encodeURIComponent(token)}`,
    env.APP_URL,
  );
  url.searchParams.set("callbackURL", RESET_CALLBACK_PATH);
  return url.toString();
}

async function sendPasswordReset(userId: string): Promise<void> {
  const target = await withSystemTx(async (tx) => {
    const [recipient] = await tx
      .select({ email: user.email, name: user.name })
      .from(user)
      .where(eq(user.id, userId));
    if (!recipient) return null;
    const [latest] = await tx
      .select({ identifier: verification.identifier })
      .from(verification)
      .where(
        and(
          eq(verification.value, userId),
          like(verification.identifier, `${RESET_IDENTIFIER_PREFIX}%`),
          gt(verification.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(verification.createdAt))
      .limit(1);
    if (!latest) return null;
    return {
      ...recipient,
      token: latest.identifier.slice(RESET_IDENTIFIER_PREFIX.length),
    };
  });
  if (!target) {
    log.info({ userId }, "no valid reset token for the user; nothing sent");
    return;
  }

  // Outside the transaction: SMTP is an external call (rule 11).
  const { subject, html, text } = await renderPasswordReset({
    name: target.name,
    url: passwordResetLink(target.token),
  });
  await sendEmail({ to: target.email, subject, text, html });
  log.info({ userId }, "password reset e-mail sent");
}
