/**
 * `supplier.create` — the platform admin creates a supplier (D16-B0; decision 012 §8; APPLIED.md D16-B0). Suppliers
 * never register themselves.
 *
 * ONE transaction (the caller's, as the platform actor), all or nothing:
 *   1. the owner's e-mail must be free (Better Auth keeps e-mails in lower case) → else 409 EMAIL_TAKEN
 *   2. the user row, WITHOUT a password and without a session — inserted directly, like `organization` and `member`
 *      at registration (decided 06.12.2026, instead of a Better Auth API call: that would commit the user on its own,
 *      so a failed company step would leave a user whose e-mail blocks the admin's next try)
 *   3. `organization` + `member` (owner), ids from Better Auth's own generator
 *   4. `org_profiles` as an APPROVED supplier (the guard trigger allows that to the platform only) and
 *      `supplier_profiles` (IBAN optional; commission = the platform default) → a supplier tax ID already used → 409
 *      TAX_ID_TAKEN
 *   5. a set-password token in Better Auth's `verification` table, valid SET_PASSWORD_LINK_DAYS: the same kind of row
 *      as a password reset, so Better Auth's reset page sets the first password (and creates the credential account)
 *   6. the audit entry and the `supplier-invite` e-mail job (the worker reads the token; the payload is the user id)
 * Answers the set-password link once, for the admin to hand over.
 *
 * `supplier.list` (D16-A0) — the platform admin's supplier list: read-only, company data from `org_profiles` only.
 */
import { generateId } from "@better-auth/core/utils/id";
import { asc, count, eq } from "drizzle-orm";
import {
  createSupplierSchema,
  listSuppliersSchema,
  SET_PASSWORD_LINK_DAYS,
  type CreatedSupplier,
  type ListSuppliersInput,
  type SupplierListPage,
} from "@/lib/schemas/supplier";
import {
  passwordResetLink,
  RESET_IDENTIFIER_PREFIX,
} from "@/server/auth/reset-link";
import {
  member,
  organization,
  orgProfiles,
  supplierProfiles,
  user,
  verification,
} from "@/server/db/schema";
import { warnIfEmptyRead } from "@/server/db/rls-debug";
import type { Tx } from "@/server/db/tx";
import { enqueue } from "@/server/jobs/enqueue";
import { getLogger } from "@/server/logger";
import type { Actor } from "./actor";
import { recordAudit } from "./audit";
import { Conflict } from "./errors";
import { isUniqueViolation } from "./organizations";
import { assertCan } from "./policy";
import { parseInput } from "./validation";

const TAX_ID_UNIQUE = "org_profiles_tax_id_type_uq";
const EMAIL_UNIQUE = "user_email_unique";
const DAY_MS = 24 * 60 * 60 * 1000;

const log = getLogger("suppliers");

const emailTaken = () =>
  new Conflict("An account with this e-mail already exists.", {
    reason: "EMAIL_TAKEN",
  });

export async function createSupplier(
  tx: Tx,
  actor: Actor,
  rawInput: unknown,
): Promise<CreatedSupplier> {
  assertCan(actor, "supplier.create");
  const input = parseInput(createSupplierSchema, rawInput);
  const email = input.owner.email.toLowerCase();
  const now = new Date();

  // 1.
  const [taken] = await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email));
  if (taken) throw emailTaken();

  // 2.–4. Every column named explicitly — never spread input into an insert (rule 13).
  const userId = generateId();
  const organizationId = generateId();
  try {
    await tx.insert(user).values({
      id: userId,
      name: input.owner.name,
      email,
      emailVerified: false,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(organization).values({
      id: organizationId,
      name: input.company.legalName,
      // Also the supplier's code at its stock / order API (mock-services answers any code).
      slug: `supplier-${organizationId.toLowerCase()}`,
      createdAt: now,
    });
    await tx.insert(member).values({
      id: generateId(),
      organizationId,
      userId,
      role: "owner",
      createdAt: now,
    });
    await tx.insert(orgProfiles).values({
      organizationId,
      type: "supplier",
      status: "approved",
      legalName: input.company.legalName,
      taxId: input.company.taxId,
      vatNumber: input.company.vatNumber ?? null,
      addressLine: input.company.addressLine,
      city: input.company.city,
      postalCode: input.company.postalCode,
      contactEmail: input.company.contactEmail,
      contactPhone: input.company.contactPhone ?? null,
    });
    await tx.insert(supplierProfiles).values({
      organizationId,
      iban: input.iban ?? null,
    });
  } catch (error) {
    if (isUniqueViolation(error, TAX_ID_UNIQUE)) {
      throw new Conflict("A supplier with this tax ID (PIB) already exists.", {
        reason: "TAX_ID_TAKEN",
      });
    }
    // Another admin created the same e-mail between step 1 and here.
    if (isUniqueViolation(error, EMAIL_UNIQUE)) throw emailTaken();
    throw error;
  }

  // 5. Like Better Auth's own reset tokens (routes/password): 24 random characters.
  const token = generateId(24);
  const expiresAt = new Date(now.getTime() + SET_PASSWORD_LINK_DAYS * DAY_MS);
  await tx.insert(verification).values({
    id: generateId(),
    identifier: `${RESET_IDENTIFIER_PREFIX}${token}`,
    value: userId,
    expiresAt,
    createdAt: now,
    updatedAt: now,
  });

  // 6. Neither the token nor the IBAN goes into the audit log.
  await recordAudit(tx, actor, {
    action: "supplier.create",
    entityType: "organization",
    entityId: organizationId,
    after: {
      legalName: input.company.legalName,
      taxId: input.company.taxId,
      ownerUserId: userId,
      ibanGiven: input.iban !== undefined,
    },
  });
  await enqueue(tx, "email.send", { template: "supplier-invite", id: userId });

  return {
    organizationId,
    setPasswordUrl: passwordResetLink(token),
    setPasswordExpiresAt: expiresAt.toISOString(),
  };
}

/**
 * Every supplier in every status (platform, D16-A0), by legal name, one page. Reads `org_profiles` only: never the
 * owner's user, the `verification` table (the set-password token) or `supplier_profiles` (the IBAN).
 */
export async function listSuppliers(
  tx: Tx,
  actor: Actor,
  rawInput: ListSuppliersInput = {},
): Promise<SupplierListPage> {
  assertCan(actor, "supplier.list");
  const input = parseInput(listSuppliersSchema, rawInput);
  const isSupplier = eq(orgProfiles.type, "supplier");

  const [counted] = await tx
    .select({ total: count() })
    .from(orgProfiles)
    .where(isSupplier);
  const rows = await tx
    .select({
      supplierId: orgProfiles.organizationId,
      legalName: orgProfiles.legalName,
      taxId: orgProfiles.taxId,
      city: orgProfiles.city,
      contactEmail: orgProfiles.contactEmail,
      status: orgProfiles.status,
      createdAt: orgProfiles.createdAt,
    })
    .from(orgProfiles)
    .where(isSupplier)
    .orderBy(asc(orgProfiles.legalName), asc(orgProfiles.organizationId))
    .limit(input.pageSize)
    .offset((input.page - 1) * input.pageSize);
  // A page past the end is empty by design: only page 1 without rows is worth the RLS hint.
  if (input.page === 1) warnIfEmptyRead(log, actor, "suppliers.list", rows);

  return {
    items: rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    })),
    total: counted?.total ?? 0,
    page: input.page,
    pageSize: input.pageSize,
  };
}
