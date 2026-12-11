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
 * agreement-requested / agreement-decided (D8-B4, `id` = the contract's id):
 *   Sent to the receiving company's contact e-mail (`org_profiles.contact_email`): the request to the supplier, the
 *   decision to the buyer. Only while the contract is still in the state the e-mail is about — a request that was
 *   decided before the job ran, or a decision on a contract that has ended since, sends nothing. So a forged or
 *   repeated payload can only resend a true message to the company it was meant for.
 *
 * order-confirmation (`id` = the order's id) / supplier-new-sub-order (`id` = the sub-order's id), D8-A2 templates:
 *   The confirmation goes to the buyer's company contact e-mail with every sub-order and line, as checkout stored them
 *   (rule 8). The supplier gets ITS sub-order only, at its company contact e-mail — and only once it may act on it:
 *   a direct sub-order right away (`createOrder` enqueues it), a platform one only after the card payment (the
 *   payment processing enqueues it, D11-B2), never a cancelled one. The same rule as `supplier.submit`; so a forged
 *   or early payload cannot tell a supplier to prepare an unpaid order.
 *
 * sub-order-status-changed (`id` = the status change, `sub_order_events.id`; D12-A1's template, D12-B1 part 4):
 *   Enqueued with the change, in the same transaction. Goes to the OTHER side's company contact e-mail (decided
 *   04.12.2026): confirmed / shipped / delivered (the supplier) → the buyer; the buyer cancelled → the supplier; the
 *   supplier cancelled → the buyer; the platform or the system cancelled → both. The supplier is never told about a
 *   card part it never heard of — the order was never paid by card (its new-sub-order e-mail goes only after payment).
 *   The buyer's cancellation e-mail names the refund (the part's gross) only when the order was paid by card. An event
 *   is history, so a repeated or forged payload can only resend a true message to a party of that sub-order.
 *
 * supplier-invite (`id` = the new supplier owner's user id; D16-B0):
 *   `createSupplier` wrote a set-password token (the same kind of row as a reset, valid SET_PASSWORD_LINK_DAYS) in the
 *   same transaction as the company. Read like password-reset: the user, their newest unexpired token, and the company
 *   they own. No token (already used, expired) → nothing sent. A forged payload can only mail a user a link to their
 *   OWN valid token.
 *
 * member-invite (`id` = the invited member's user id; S7-B1, ADR 020):
 *   `inviteMember` wrote the token in the same transaction as the membership. Read like supplier-invite: the user, their
 *   newest unexpired token, and the company they are a `member` of. A forged payload can only mail a user a link to
 *   their OWN valid token.
 *
 * Sending twice (a retry after the SMTP server answered but the worker crashed) gives the same mail twice — accepted.
 */
import { and, asc, desc, eq, gt, inArray, like, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { env } from "@/env.core";
import { invoicePath } from "@/lib/orders/invoice-path";
import { SET_PASSWORD_LINK_DAYS } from "@/lib/schemas/supplier";
import {
  passwordResetLink,
  RESET_IDENTIFIER_PREFIX,
} from "@/server/auth/reset-link";
import type { DeliverySnapshot, BuyerSnapshot } from "@/lib/schemas/proforma";
import {
  member,
  orderLines,
  orderPayments,
  orders,
  orgProfiles,
  proformaInvoices,
  subOrderEvents,
  subOrders,
  supplierAgreements,
  user,
  verification,
} from "@/server/db/schema";
import { withSystemTx, type Tx } from "@/server/db/tx";
import { sideOf } from "@/server/domain/orders";
import { sendEmail } from "@/server/email/send";
import {
  renderAgreementDecided,
  renderAgreementRequested,
} from "@/server/email/templates/agreement";
import {
  renderOrderConfirmation,
  renderSupplierNewSubOrder,
  type OrderEmailLine,
} from "@/server/email/templates/order";
import { renderPasswordReset } from "@/server/email/templates/password-reset";
import { renderSupplierInvite } from "@/server/email/templates/supplier-invite";
import { renderMemberInvite } from "@/server/email/templates/member-invite";
import {
  renderSubOrderStatusChanged,
  type SubOrderStatusChangedInput,
} from "@/server/email/templates/sub-order-status";
import { getLogger } from "@/server/logger";
import type { Payload } from "./queues";
import { cardPartCovered } from "./supplier-submit";

const log = getLogger("email");

export async function processEmailSend(
  data: Payload<"email.send">,
): Promise<void> {
  if (data.template === "password-reset") {
    await sendPasswordReset(data.id);
    return;
  }
  if (data.template === "agreement-requested") {
    await sendAgreementRequested(data.id);
    return;
  }
  if (data.template === "agreement-decided") {
    await sendAgreementDecided(data.id);
    return;
  }
  if (data.template === "order-confirmation") {
    await sendOrderConfirmation(data.id);
    return;
  }
  if (data.template === "supplier-new-sub-order") {
    await sendSupplierNewSubOrder(data.id);
    return;
  }
  if (data.template === "sub-order-status-changed") {
    await sendSubOrderStatusChanged(data.id);
    return;
  }
  if (data.template === "supplier-invite") {
    await sendSupplierInvite(data.id);
    return;
  }
  if (data.template === "member-invite") {
    await sendMemberInvite(data.id);
    return;
  }
  // Every template has its branch: a new one in queues.ts fails to compile here until it gets one.
  const unhandled: never = data.template;
  throw new Error(`no e-mail branch for template ${String(unhandled)}`);
}

/** The user and their newest unexpired set-password / reset token (`null`: nothing to send). */
async function loadTokenTarget(tx: Tx, userId: string) {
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
}

async function sendPasswordReset(userId: string): Promise<void> {
  const target = await withSystemTx((tx) => loadTokenTarget(tx, userId));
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

async function sendSupplierInvite(userId: string): Promise<void> {
  const target = await withSystemTx(async (tx) => {
    const found = await loadTokenTarget(tx, userId);
    if (!found) return null;
    const [company] = await tx
      .select({ legalName: orgProfiles.legalName })
      .from(member)
      .innerJoin(
        orgProfiles,
        eq(orgProfiles.organizationId, member.organizationId),
      )
      .where(
        and(
          eq(member.userId, userId),
          eq(member.role, "owner"),
          eq(orgProfiles.type, "supplier"),
        ),
      )
      .limit(1);
    return company ? { ...found, company: company.legalName } : null;
  });
  if (!target) {
    log.info({ userId }, "no supplier owner with a valid token; nothing sent");
    return;
  }

  const { subject, html, text } = await renderSupplierInvite({
    name: target.name,
    company: target.company,
    email: target.email,
    url: passwordResetLink(target.token),
    days: SET_PASSWORD_LINK_DAYS,
  });
  await sendEmail({ to: target.email, subject, text, html });
  log.info({ userId }, "supplier invite e-mail sent");
}

async function sendMemberInvite(userId: string): Promise<void> {
  const target = await withSystemTx(async (tx) => {
    const found = await loadTokenTarget(tx, userId);
    if (!found) return null;
    const [company] = await tx
      .select({ legalName: orgProfiles.legalName })
      .from(member)
      .innerJoin(
        orgProfiles,
        eq(orgProfiles.organizationId, member.organizationId),
      )
      .where(and(eq(member.userId, userId), eq(member.role, "member")))
      .limit(1);
    return company ? { ...found, company: company.legalName } : null;
  });
  if (!target) {
    log.info({ userId }, "no invited member with a valid token; nothing sent");
    return;
  }

  // Outside the transaction: SMTP is an external call (rule 11).
  const { subject, html, text } = await renderMemberInvite({
    name: target.name,
    company: target.company,
    email: target.email,
    url: passwordResetLink(target.token),
    days: SET_PASSWORD_LINK_DAYS,
  });
  await sendEmail({ to: target.email, subject, text, html });
  log.info({ userId }, "member invite e-mail sent");
}

// ───────────────────────── contracts (D8-B4) ─────────────────────────

/** Where each side handles its contracts (the sidebar's links; the screens come with D9-A3 / D12-A3). */
export const AGREEMENT_PATHS = {
  supplier: "/dobavljac/ugovori",
  buyer: "/kupac/ugovori",
} as const;

const buyerProfile = alias(orgProfiles, "buyer_profile");
const supplierProfile = alias(orgProfiles, "supplier_profile");

/** The contract with both companies' name and contact e-mail, read as the worker (no actor). */
async function loadAgreementForEmail(agreementId: string) {
  return withSystemTx(async (tx) => {
    const [row] = await tx
      .select({
        status: supplierAgreements.status,
        paymentTermDays: supplierAgreements.paymentTermDays,
        buyerNote: supplierAgreements.buyerNote,
        supplierNote: supplierAgreements.supplierNote,
        buyerName: buyerProfile.legalName,
        buyerEmail: buyerProfile.contactEmail,
        supplierName: supplierProfile.legalName,
        supplierEmail: supplierProfile.contactEmail,
      })
      .from(supplierAgreements)
      .innerJoin(
        buyerProfile,
        eq(buyerProfile.organizationId, supplierAgreements.buyerOrgId),
      )
      .innerJoin(
        supplierProfile,
        eq(supplierProfile.organizationId, supplierAgreements.supplierOrgId),
      )
      .where(eq(supplierAgreements.id, agreementId));
    return row ?? null;
  });
}

async function sendAgreementRequested(agreementId: string): Promise<void> {
  const agreement = await loadAgreementForEmail(agreementId);
  if (agreement?.status !== "requested") {
    log.info(
      { agreementId, status: agreement?.status ?? null },
      "contract is not a pending request; nothing sent",
    );
    return;
  }
  const { subject, html, text } = await renderAgreementRequested({
    buyerName: agreement.buyerName,
    buyerNote: agreement.buyerNote,
    // The list filtered to the requests that wait for an answer (contract-list-query.ts).
    url: new URL(
      `${AGREEMENT_PATHS.supplier}?status=requested`,
      env.APP_URL,
    ).toString(),
  });
  await sendEmail({ to: agreement.supplierEmail, subject, text, html });
  log.info({ agreementId }, "contract request e-mail sent");
}

async function sendAgreementDecided(agreementId: string): Promise<void> {
  const agreement = await loadAgreementForEmail(agreementId);
  if (agreement?.status !== "active" && agreement?.status !== "rejected") {
    log.info(
      { agreementId, status: agreement?.status ?? null },
      "contract is not freshly decided; nothing sent",
    );
    return;
  }
  const { subject, html, text } = await renderAgreementDecided({
    supplierName: agreement.supplierName,
    accepted: agreement.status === "active",
    paymentTermDays: agreement.paymentTermDays,
    supplierNote: agreement.supplierNote,
    url: new URL(AGREEMENT_PATHS.buyer, env.APP_URL).toString(),
  });
  await sendEmail({ to: agreement.buyerEmail, subject, text, html });
  log.info({ agreementId }, "contract decision e-mail sent");
}

// ───────────────────────── orders (D8-A2 templates) ─────────────────────────

/**
 * The buyer's order and the supplier's sub-orders: the list pages open a row's side panel with `?open=<id>`
 * (D10-A1). There is no `/kupac/porudzbine/<id>` page.
 */
export const ORDER_PATHS = {
  buyerOrder: (orderId: string) =>
    `/kupac/porudzbine?open=${encodeURIComponent(orderId)}`,
  supplierSubOrders: "/dobavljac/porudzbine",
  supplierSubOrder: (subOrderId: string) =>
    `/dobavljac/porudzbine?open=${encodeURIComponent(subOrderId)}`,
} as const;

/** The payload id is untrusted (rule 11): anything but a UUID is "no such row", not a database error and a retry. */
const isUuid = (id: string) => z.uuid().safeParse(id).success;

/** Exactly what the templates print of a line (`OrderEmailLine`), plus the sub-order it belongs to. */
const lineColumns = {
  subOrderId: orderLines.subOrderId,
  sku: orderLines.sku,
  name: orderLines.name,
  unit: orderLines.unit,
  quantity: orderLines.quantity,
  unitPriceCents: orderLines.unitPriceCents,
  vatRateBps: orderLines.vatRateBps,
  lineNetCents: orderLines.lineNetCents,
};

/**
 * Sub-order numbers end in `-1` … `-N`; plain text order would put `-10` before `-2`. All numbers of one order share
 * the prefix, so the shorter number comes first, then the text.
 */
const bySubOrderNumber = [
  sql`length(${subOrders.number})`,
  asc(subOrders.number),
];

async function sendOrderConfirmation(orderId: string): Promise<void> {
  const found = !isUuid(orderId)
    ? null
    : await withSystemTx(async (tx) => {
        const [order] = await tx
          .select({
            number: orders.number,
            placedAt: orders.placedAt,
            netCents: orders.netCents,
            vatCents: orders.vatCents,
            grossCents: orders.grossCents,
            deliverySnapshot: orders.deliverySnapshot,
            buyerEmail: orgProfiles.contactEmail,
            // An order with a card part has a pro-forma (D13-B1): the e-mail links its PDF.
            hasProforma: sql<boolean>`exists (select 1 from ${proformaInvoices} where ${proformaInvoices.orderId} = ${orders.id})`,
          })
          .from(orders)
          .innerJoin(
            orgProfiles,
            eq(orgProfiles.organizationId, orders.buyerOrgId),
          )
          .where(eq(orders.id, orderId));
        if (!order) return null;
        const subs = await tx
          .select({
            id: subOrders.id,
            number: subOrders.number,
            mode: subOrders.mode,
            netCents: subOrders.netCents,
            vatCents: subOrders.vatCents,
            grossCents: subOrders.grossCents,
            supplierName: orgProfiles.legalName,
          })
          .from(subOrders)
          .innerJoin(
            orgProfiles,
            eq(orgProfiles.organizationId, subOrders.supplierOrgId),
          )
          .where(eq(subOrders.orderId, orderId))
          .orderBy(...bySubOrderNumber);
        const lines =
          subs.length === 0
            ? []
            : await tx
                .select(lineColumns)
                .from(orderLines)
                .where(
                  inArray(
                    orderLines.subOrderId,
                    subs.map((s) => s.id),
                  ),
                )
                .orderBy(asc(orderLines.position));
        return { order, subs, lines };
      });
  if (!found) {
    log.info({ orderId }, "no such order; nothing sent");
    return;
  }

  // Outside the transaction: SMTP is an external call (rule 11).
  const { order, subs, lines } = found;
  const { subject, html, text } = await renderOrderConfirmation({
    order,
    delivery: order.deliverySnapshot as DeliverySnapshot,
    subOrders: subs.map((sub) => ({
      ...sub,
      lines: lines.filter((line) => line.subOrderId === sub.id),
    })),
    url: new URL(ORDER_PATHS.buyerOrder(orderId), env.APP_URL).toString(),
    invoiceUrl: order.hasProforma
      ? new URL(invoicePath(orderId), env.APP_URL).toString()
      : null,
  });
  await sendEmail({ to: order.buyerEmail, subject, text, html });
  log.info({ orderId }, "order confirmation e-mail sent");
}

async function sendSupplierNewSubOrder(subOrderId: string): Promise<void> {
  const found = !isUuid(subOrderId)
    ? null
    : await withSystemTx(async (tx) => {
        const [sub] = await tx
          .select({
            number: subOrders.number,
            mode: subOrders.mode,
            status: subOrders.status,
            paid: subOrders.orderPaymentStatus,
            netCents: subOrders.netCents,
            vatCents: subOrders.vatCents,
            grossCents: subOrders.grossCents,
            createdAt: subOrders.createdAt,
            buyerSnapshot: subOrders.buyerSnapshot,
            deliverySnapshot: subOrders.deliverySnapshot,
            supplierEmail: orgProfiles.contactEmail,
          })
          .from(subOrders)
          .innerJoin(
            orgProfiles,
            eq(orgProfiles.organizationId, subOrders.supplierOrgId),
          )
          .where(eq(subOrders.id, subOrderId));
        if (!sub) return null;
        const lines: OrderEmailLine[] = await tx
          .select(lineColumns)
          .from(orderLines)
          .where(eq(orderLines.subOrderId, subOrderId))
          .orderBy(asc(orderLines.position));
        return { sub, lines };
      });
  if (!found) {
    log.info({ subOrderId }, "no such sub-order; nothing sent");
    return;
  }
  const { sub, lines } = found;
  // The supplier hears of a sub-order only once it may act on it — the same rule as `supplier.submit`.
  if (
    sub.status === "cancelled" ||
    (sub.mode === "platform" && !cardPartCovered(sub.paid))
  ) {
    log.info(
      { subOrderId, status: sub.status, mode: sub.mode, paid: sub.paid },
      "sub-order cancelled or its card payment not confirmed; nothing sent",
    );
    return;
  }

  const { subject, html, text } = await renderSupplierNewSubOrder({
    subOrder: sub,
    buyer: sub.buyerSnapshot as BuyerSnapshot,
    delivery: sub.deliverySnapshot as DeliverySnapshot,
    lines,
    url: new URL(ORDER_PATHS.supplierSubOrders, env.APP_URL).toString(),
  });
  await sendEmail({ to: sub.supplierEmail, subject, text, html });
  log.info({ subOrderId }, "new sub-order e-mail sent");
}

// ───────────────────────── sub-order status (D12-B1 part 4) ─────────────────────────

const buyerOrg = alias(orgProfiles, "status_buyer");
const supplierOrg = alias(orgProfiles, "status_supplier");
/** A status change that has an e-mail: the first event (`pending`, the sub-order was created) has none. */
const EMAILED_STATUSES = ["confirmed", "shipped", "delivered", "cancelled"];

async function sendSubOrderStatusChanged(eventId: string): Promise<void> {
  // A bigint identity: digits only, or it is "no such event", not a database error and a retry.
  const found = !/^[1-9][0-9]{0,17}$/.test(eventId)
    ? null
    : await withSystemTx(async (tx) => {
        const [row] = await tx
          .select({
            toStatus: subOrderEvents.toStatus,
            actorUserId: subOrderEvents.actorUserId,
            actorOrgId: subOrderEvents.actorOrgId,
            note: subOrderEvents.note,
            subOrderId: subOrders.id,
            subOrderNumber: subOrders.number,
            mode: subOrders.mode,
            grossCents: subOrders.grossCents,
            buyerOrgId: subOrders.buyerOrgId,
            supplierOrgId: subOrders.supplierOrgId,
            orderId: orders.id,
            orderNumber: orders.number,
            buyerName: buyerOrg.legalName,
            buyerEmail: buyerOrg.contactEmail,
            supplierName: supplierOrg.legalName,
            supplierEmail: supplierOrg.contactEmail,
            // The card money arrived (a receipt), whatever happened to it since.
            cardPaid: sql<boolean>`exists (select 1 from ${orderPayments} where ${orderPayments.orderId} = ${orders.id} and ${orderPayments.type} = 'receipt')`,
          })
          .from(subOrderEvents)
          .innerJoin(subOrders, eq(subOrders.id, subOrderEvents.subOrderId))
          .innerJoin(orders, eq(orders.id, subOrders.orderId))
          .innerJoin(
            buyerOrg,
            eq(buyerOrg.organizationId, subOrders.buyerOrgId),
          )
          .innerJoin(
            supplierOrg,
            eq(supplierOrg.organizationId, subOrders.supplierOrgId),
          )
          .where(eq(subOrderEvents.id, Number(eventId)));
        return row ?? null;
      });
  if (!found || !EMAILED_STATUSES.includes(found.toStatus)) {
    log.info(
      { eventId, toStatus: found?.toStatus ?? null },
      "no status change to tell anyone about; nothing sent",
    );
    return;
  }

  const by = sideOf(found, found);
  const cancelled = found.toStatus === "cancelled";
  // The supplier has heard of a card part only once it was paid (its new-sub-order e-mail).
  const supplierKnows = found.mode === "direct" || found.cardPaid;
  const audiences: SubOrderStatusChangedInput["audience"][] = [];
  if (by !== "buyer") audiences.push("buyer");
  if (by !== "supplier" && supplierKnows) audiences.push("supplier");

  for (const audience of audiences) {
    const { subject, html, text } = await renderSubOrderStatusChanged({
      audience,
      orderNumber: found.orderNumber,
      subOrderNumber: found.subOrderNumber,
      supplierName: found.supplierName,
      buyerName: found.buyerName,
      toStatus: found.toStatus as SubOrderStatusChangedInput["toStatus"],
      by,
      reason: cancelled ? found.note : null,
      // Decision 012 §6: a cancelled paid card part goes back whole — its gross.
      refundCents:
        cancelled && found.mode === "platform" && found.cardPaid
          ? found.grossCents
          : null,
      url: new URL(
        audience === "buyer"
          ? ORDER_PATHS.buyerOrder(found.orderId)
          : ORDER_PATHS.supplierSubOrder(found.subOrderId),
        env.APP_URL,
      ).toString(),
    });
    await sendEmail({
      to: audience === "buyer" ? found.buyerEmail : found.supplierEmail,
      subject,
      text,
      html,
    });
  }
  log.info(
    { eventId, toStatus: found.toStatus, by, sentTo: audiences },
    "sub-order status e-mail sent",
  );
}
