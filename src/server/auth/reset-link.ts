/**
 * The set-password link (D6-B3; D16-B0). Better Auth keeps a reset token in its `verification` table as
 * `reset-password:<token>` → the user's id; its `/reset-password/<token>` route checks it and redirects to our page,
 * where the new password is posted. A user without a password yet (a supplier the admin created) gets one the same
 * way: Better Auth creates the credential account on the first reset.
 *
 * Plain module (no React, no Next.js): the domain (createSupplier) and the worker's e-mail processor both build the
 * link here, so the e-mail and the admin's screen always show the same one.
 */
import { env } from "@/env.core";

/** Better Auth's `verification.identifier` for a reset token (node_modules/better-auth … routes/password). */
export const RESET_IDENTIFIER_PREFIX = "reset-password:";

/** Where the link lands after Better Auth checked the token; the same `redirectTo` as forgot-password-form.tsx. */
const RESET_CALLBACK_PATH = "/reset-password";

/** The link: Better Auth's own `/reset-password/<token>` route, which then redirects to our page. */
export function passwordResetLink(token: string): string {
  const url = new URL(
    `/api/auth/reset-password/${encodeURIComponent(token)}`,
    env.APP_URL,
  );
  url.searchParams.set("callbackURL", RESET_CALLBACK_PATH);
  return url.toString();
}
