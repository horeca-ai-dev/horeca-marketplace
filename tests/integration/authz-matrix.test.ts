/**
 * D14-B1 — the authorization matrix at the SERVICE level, with real foreign ids (IDOR).
 *
 * `policy-matrix.test.ts` proves that PERMISSIONS says what permission-matrix.md says. This file proves that the
 * SERVICES do it: every implemented action is called as each kind of actor — buyer / supplier × owner / member, the
 * platform, and an organization of the same type that is not party to the resource — on a real, migrated Postgres with
 * RLS on.
 * An action that targets a resource gets the REAL id of organization A's resource, so for organization B it is a
 * foreign id that exists (the IDOR case), not a made-up one.
 *
 * The expected outcome is read from the document (`parseAllowed` + `expectedOutcome`, written independently of
 * `decide()`): another area → not found · a foreign resource → not found (the platform may cross organizations) · a
 * member doing an owner action → forbidden · otherwise allowed. Where a service rightly answers something else, the
 * case lists that as a deviation WITH its reason.
 *
 * Every call runs in its own transaction that is rolled back afterwards, so the cases cannot change each other
 * (a deactivated category, a cancelled import, a confirmed sub-order). A coverage test fails when an action of
 * PERMISSIONS has no case and is not listed as not built or covered elsewhere (D14-B1, #247).
 */
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "@/env.core";
import {
  getAttributeSuggestion,
  requestAttributeSuggestion,
} from "@/server/ai/suggestions";
import { getSearchInterpretation, interpretSearch } from "@/server/ai/search";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { seedSettings } from "@/server/db/seed/settings";
import { withTx, type Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  acceptAgreement,
  endAgreement,
  getAgreement,
  rejectAgreement,
  requestAgreement,
} from "@/server/domain/agreements";
import {
  getBankDetails,
  getSupplierBankDetails,
  updateBankDetails,
} from "@/server/domain/bank-details";
import {
  archiveLocation,
  createLocation,
  listLocations,
  updateLocation,
} from "@/server/domain/buyer-locations";
import {
  createCategory,
  deactivateCategory,
  listCategoryTree,
  reactivateCategory,
  renameCategory,
} from "@/server/domain/categories";
import { createSupplier, listSuppliers } from "@/server/domain/suppliers";
import {
  addCartItem,
  getCart,
  removeCartItem,
  updateCartItem,
} from "@/server/domain/cart";
import {
  cancelCsvImport,
  confirmCsvImport,
  createCsvImport,
  getCsvImport,
} from "@/server/domain/csv-imports";
import { getInvoiceFile } from "@/server/domain/invoices";
import {
  getOwnLedger,
  getSupplierLedger,
  listSupplierBalances,
  recordAdjustment,
  recordCommissionPayment,
  recordPayout,
  setDefaultCommissionRate,
} from "@/server/domain/ledger";
import { listMyOrganizations } from "@/server/domain/my-organizations";
import {
  cancelInvitation,
  inviteMember,
  listMembers,
} from "@/server/domain/members";
import {
  closeRfq,
  createRfq,
  getRfq,
  listRfqSuppliers,
  listRfqs,
  submitRfqQuote,
} from "@/server/domain/rfq";
import {
  getOrder,
  getSubOrder,
  listOrders,
  listSubOrders,
} from "@/server/domain/orders";
import { getOrgProfile, updateOrgProfile } from "@/server/domain/org-profile";
import { getOrderPayments } from "@/server/domain/payments";
import {
  createBuyerPrice,
  getProductPricing,
  setPriceTiers,
} from "@/server/domain/prices";
import { PERMISSIONS, type Action } from "@/server/domain/policy";
import {
  addProductImage,
  deleteProductImage,
  reorderProductImages,
} from "@/server/domain/product-images";
import {
  createProduct,
  getProduct,
  listProducts,
  setProductStatus,
  updateProduct,
} from "@/server/domain/products";
import { transitionSubOrder } from "@/server/domain/sub-order-transitions";
import {
  expectedOutcome,
  outcomeOf,
  parseAllowed,
  parseMatrixRows,
  type ServiceOutcome,
} from "@/server/domain/testing/authz-harness";
import { stopWebBoss } from "@/server/jobs/boss";
import { csvImportKey, productOriginalKey } from "@/server/storage/keys";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const {
  carts,
  cartItems,
  categories,
  csvImports,
  ledgerEntries,
  orderPayments,
  orders,
  orgProfiles,
  productImages,
  products,
  proformaInvoices,
  subOrderEvents,
  subOrders,
  supplierAgreements,
} = schema;

// ── The document ────────────────────────────────────────────────────────────────────────────────
const documented = new Map(
  parseMatrixRows(
    readFileSync(
      new URL(
        "../../docs/decisions-9-11/permission-matrix.md",
        import.meta.url,
      ),
      "utf8",
    ),
  ).flatMap((row) => row.actions.map((name) => [name, row.allowed])),
);

// ── The organizations and actors ────────────────────────────────────────────────────────────────
const run = randomBytes(4).toString("hex");
const ORG = {
  buyerA: `t_azBuyA_${run}`,
  buyerB: `t_azBuyB_${run}`,
  supplierA: `t_azSupA_${run}`,
  supplierB: `t_azSupB_${run}`,
  platform: `t_azPlat_${run}`,
  // Not an actor: only the other side of supplier A's ACTIVE contract, so supplier A may give it a buyer price (S1).
  buyerC: `t_azBuyC_${run}`,
} as const;
const orgIds = Object.values(ORG);
const orgTypeOf = (org: string): Actor["orgType"] =>
  org === ORG.platform
    ? "platform"
    : org === ORG.buyerA || org === ORG.buyerB || org === ORG.buyerC
      ? "buyer"
      : "supplier";

const actor = (org: string, role: Actor["role"]): Actor => ({
  userId: `u_${org}_${role}`,
  orgId: org,
  orgType: orgTypeOf(org),
  role,
});

/**
 * A owns the resources below; B is the same type and is party to none of them — for B, A's ids are foreign. The one
 * exception: supplier B is the other side of buyer A's ACTIVE contract (a pair has only one open contract, and A–A
 * already has a requested one), so for that contract supplier A is the foreign supplier.
 */
const WHO = {
  buyerAOwner: actor(ORG.buyerA, "owner"),
  buyerAMember: actor(ORG.buyerA, "member"),
  buyerBOwner: actor(ORG.buyerB, "owner"),
  supplierAOwner: actor(ORG.supplierA, "owner"),
  supplierAMember: actor(ORG.supplierA, "member"),
  supplierBOwner: actor(ORG.supplierB, "owner"),
  platform: actor(ORG.platform, "owner"),
} as const;
type Who = keyof typeof WHO;
const everybody = Object.keys(WHO) as Who[];

const taxIds = new Map<string, string>(
  orgIds.map((org) => [org, String(randomInt(10_000_000, 99_999_999))]),
);

// ── Organization A's resources (filled in beforeAll) ────────────────────────────────────────────
const w = {
  rootId: "",
  leafId: "",
  productA: "", // supplier A's draft product (no other organization sees a draft)
  imageA: "", // a ready image of productA
  locationA: "", // buyer A's non-default delivery location
  importA: "", // supplier A's validated CSV import with one valid row
  productActive: "", // supplier A's active product: buyer A has it in the cart; anybody may add it
  orderA: "", // buyer A's order with supplier A: three direct sub-orders and a pro-forma
  subPending: "",
  subConfirmed: "",
  subShipped: "",
  requestedAB: "", // contract buyer A → supplier A, requested
  activeAB: "", // contract buyer A – supplier B, active
  aiRequestA: "", // supplier A's pending AI suggestion request
  aiSearchA: "", // buyer A's pending AI search interpretation
  rfqA: "", // buyer A's open RFQ; supplier A is invited
  invitedA: `u_azInv_${run}`, // a colleague buyer A's owner invited (no password yet)
};

// ── The cases ───────────────────────────────────────────────────────────────────────────────────
type Case = {
  action: Action;
  /** What the call names: nothing (the actor's own organization) or a resource these organizations are party to. */
  target: "context" | { owners: readonly string[] };
  /** When one action has several cases (several services). */
  label?: string;
  call: (tx: Tx, a: Actor) => Promise<unknown>;
  /** Where the service rightly answers something other than the document's simple rule — always with the reason. */
  deviations?: Partial<Record<Who, { outcome: ServiceOutcome; why: string }>>;
};

const unique = () => `${run}-${randomBytes(3).toString("hex")}`;
/** A date `n` days from now (UTC is close enough: the RFQ windows are 60 and 90 days wide). */
const inDays = (n: number) =>
  new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

const profileInput = (a: Actor) => ({
  legalName: `Firma ${a.orgId}`,
  taxId: taxIds.get(a.orgId)!, // unchanged: a new tax id could collide
  addressLine: "Nova ulica 2",
  city: "Nikšić",
  postalCode: "81400",
  contactEmail: `${a.orgId.toLowerCase()}@example.test`,
});

const locationInput = {
  label: "Magacin",
  addressLine: "Ulica 3",
  city: "Bar",
  postalCode: "85000",
};

const productInput = () => ({
  categoryId: w.leafId,
  name: "Tacna za posluživanje",
  unit: "piece" as const,
  minOrderQty: 1,
  orderStep: 1,
  basePriceCents: 1500,
  vatRateBps: 2100,
  attributes: {},
});

const CASES: Case[] = [
  // ── Account & organization
  {
    action: "org.switchActive",
    target: "context",
    call: (tx, a) => listMyOrganizations(tx, a),
  },
  {
    action: "orgProfile.view",
    target: "context",
    call: (tx, a) => getOrgProfile(tx, a),
  },
  {
    action: "orgProfile.update",
    target: "context",
    call: (tx, a) => updateOrgProfile(tx, a, profileInput(a)),
  },
  {
    action: "supplierProfile.viewBankDetails",
    target: "context",
    call: (tx, a) => getBankDetails(tx, a),
    deviations: {
      platform: {
        outcome: "not_found",
        why: "getBankDetails reads the ACTOR's own IBAN and the platform has none; it reads a supplier's with getSupplierBankDetails (the next case)",
      },
    },
  },
  {
    action: "supplierProfile.viewBankDetails",
    label: "a supplier's bank details (getSupplierBankDetails)",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) =>
      getSupplierBankDetails(tx, a, { supplierId: ORG.supplierA }),
  },
  {
    action: "supplierProfile.updateBankDetails",
    target: "context",
    call: (tx, a) =>
      updateBankDetails(tx, a, { iban: "ME25505000012345678951" }),
  },
  {
    action: "buyerLocation.list",
    target: "context",
    call: (tx, a) => listLocations(tx, a),
  },
  {
    action: "buyerLocation.create",
    target: "context",
    call: (tx, a) => createLocation(tx, a, locationInput),
  },
  {
    action: "buyerLocation.update",
    target: { owners: [ORG.buyerA] },
    call: (tx, a) =>
      updateLocation(tx, a, { locationId: w.locationA, ...locationInput }),
  },
  {
    action: "buyerLocation.archive",
    target: { owners: [ORG.buyerA] },
    call: (tx, a) => archiveLocation(tx, a, { locationId: w.locationA }),
  },

  // ── Catalogue
  {
    action: "product.view",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) => getProduct(tx, a, w.productA),
  },
  {
    action: "product.list",
    target: "context",
    call: (tx, a) => listProducts(tx, a),
  },
  {
    action: "product.create",
    target: "context",
    call: (tx, a) =>
      createProduct(tx, a, { sku: `AZ-${unique()}`, ...productInput() }),
  },
  {
    action: "product.update",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) => updateProduct(tx, a, w.productA, productInput()),
  },
  {
    action: "product.setStatus",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) =>
      setProductStatus(tx, a, { productId: w.productA, event: "archive" }),
  },
  {
    action: "ai.suggestAttributes",
    label: "request a suggestion (requestAttributeSuggestion)",
    target: "context",
    call: (tx, a) =>
      requestAttributeSuggestion(tx, a, {
        categoryId: w.leafId,
        description: "Tacna od nerđajućeg čelika, 40 x 30 cm, za posluživanje.",
      }),
  },
  {
    action: "ai.suggestAttributes",
    label: "read it (getAttributeSuggestion)",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) => getAttributeSuggestion(tx, a, { requestId: w.aiRequestA }),
  },
  {
    action: "search.naturalLanguage",
    label: "ask for an interpretation (interpretSearch)",
    target: "context",
    call: (tx, a) =>
      interpretSearch(tx, a, { query: "nerđajuća kolica do 200 eura" }),
  },
  {
    action: "search.naturalLanguage",
    label: "read it (getSearchInterpretation)",
    target: { owners: [ORG.buyerA] },
    call: (tx, a) => getSearchInterpretation(tx, a, { requestId: w.aiSearchA }),
    deviations: {
      platform: {
        outcome: "not_found",
        why: "every organization reads only the interpretations it asked for (the matrix's scope); the platform has no screen for another organization's searches",
      },
    },
  },
  {
    action: "priceTier.manage",
    label: "replace a product's tiers (setPriceTiers)",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) =>
      setPriceTiers(tx, a, {
        productId: w.productA,
        tiers: [{ minQuantity: 10, unitPriceCents: 900 }],
      }),
  },
  {
    action: "buyerPrice.manage",
    label: "create a buyer price (createBuyerPrice)",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) =>
      createBuyerPrice(tx, a, {
        productId: w.productA,
        buyerOrgId: ORG.buyerC, // supplier A's active contract
        unitPriceCents: 800,
        validFrom: "2026-01-01",
        validTo: null,
      }),
  },
  {
    action: "price.viewBuyerSpecific",
    label: "the price editor of a product (getProductPricing)",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) => getProductPricing(tx, a, w.productA),
  },
  {
    action: "productImage.upload",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) =>
      addProductImage(tx, a, {
        productId: w.productA,
        imageId: randomUUID(),
        contentType: "image/jpeg",
        sizeBytes: 100,
      }),
  },
  {
    action: "productImage.delete",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) => deleteProductImage(tx, a, { imageId: w.imageA }),
  },
  {
    action: "productImage.reorder",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) =>
      reorderProductImages(tx, a, {
        productId: w.productA,
        imageIds: [w.imageA],
      }),
  },
  {
    action: "csvImport.upload",
    target: "context",
    call: (tx, a) =>
      createCsvImport(tx, a, {
        importId: randomUUID(),
        categoryId: w.leafId,
        filename: "ponuda.csv",
      }),
    deviations: {
      supplierAOwner: {
        outcome: "conflict",
        why: "A already has an import that has not finished (importA): one per supplier — checked after the permission",
      },
      supplierAMember: {
        outcome: "conflict",
        why: "the same organization A, the same open import",
      },
    },
  },
  {
    action: "csvImport.confirm",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) => confirmCsvImport(tx, a, w.importA),
  },
  {
    action: "csvImport.cancel",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) => cancelCsvImport(tx, a, w.importA),
  },
  {
    action: "csvImport.view",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) => getCsvImport(tx, a, w.importA),
  },

  // ── Categories (the platform's; no organization owns a category)
  {
    action: "category.view",
    target: "context",
    call: (tx, a) => listCategoryTree(tx, a),
  },
  {
    action: "supplier.create",
    target: "context",
    call: (tx, a) =>
      createSupplier(tx, a, {
        company: {
          legalName: `Novi dobavljač ${unique()}`,
          taxId: String(randomInt(10_000_000, 99_999_999)),
          addressLine: "Obala 1",
          city: "Bar",
          postalCode: "85000",
          contactEmail: `novi-${unique()}@example.test`,
        },
        owner: {
          name: "Novi vlasnik",
          email: `vlasnik-${unique()}@example.test`,
        },
      }),
  },
  {
    action: "supplier.list",
    target: "context",
    call: (tx, a) => listSuppliers(tx, a),
  },
  {
    action: "category.create",
    target: "context",
    call: (tx, a) =>
      createCategory(tx, a, { parentId: w.rootId, name: `Nova ${unique()}` }),
  },
  {
    action: "category.update",
    target: "context",
    call: (tx, a) =>
      renameCategory(tx, a, { categoryId: w.leafId, name: `Ime ${unique()}` }),
  },
  {
    action: "category.deactivate",
    target: "context",
    call: (tx, a) => deactivateCategory(tx, a, { categoryId: w.leafId }),
  },
  {
    action: "category.reactivate",
    target: "context",
    call: (tx, a) => reactivateCategory(tx, a, { categoryId: w.leafId }),
  },

  // ── Cart (each buyer's own; buyer A's line is foreign to buyer B)
  {
    action: "cart.view",
    target: "context",
    call: (tx, a) => getCart(tx, a),
  },
  {
    action: "cart.addItem",
    target: "context",
    call: (tx, a) =>
      addCartItem(tx, a, { productId: w.productActive, quantity: 1 }),
  },
  {
    action: "cart.updateItem",
    target: { owners: [ORG.buyerA] },
    call: (tx, a) =>
      updateCartItem(tx, a, { productId: w.productActive, quantity: 2 }),
  },
  {
    action: "cart.removeItem",
    target: { owners: [ORG.buyerA] },
    call: (tx, a) => removeCartItem(tx, a, { productId: w.productActive }),
    deviations: {
      buyerBOwner: {
        outcome: "allowed",
        why: "a line is named by product within the actor's OWN cart and removing is idempotent: B's cart has no such line, so nothing changes and A's line stays (next test)",
      },
    },
  },

  // ── Orders and sub-orders (buyer A's order, supplier A's sub-orders)
  {
    action: "order.list",
    target: "context",
    call: (tx, a) => listOrders(tx, a),
  },
  {
    action: "order.view",
    target: { owners: [ORG.buyerA] },
    call: (tx, a) => getOrder(tx, a, { orderId: w.orderA }),
  },
  {
    action: "subOrder.list",
    target: "context",
    call: (tx, a) => listSubOrders(tx, a),
  },
  {
    action: "subOrder.view",
    target: { owners: [ORG.buyerA, ORG.supplierA] },
    call: (tx, a) => getSubOrder(tx, a, { subOrderId: w.subPending }),
  },
  {
    action: "subOrder.confirm",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) =>
      transitionSubOrder(tx, a, { subOrderId: w.subPending, event: "confirm" }),
  },
  {
    action: "subOrder.ship",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) =>
      transitionSubOrder(tx, a, { subOrderId: w.subConfirmed, event: "ship" }),
  },
  {
    action: "subOrder.deliver",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) =>
      transitionSubOrder(tx, a, { subOrderId: w.subShipped, event: "deliver" }),
  },
  {
    action: "subOrder.cancel",
    target: { owners: [ORG.buyerA, ORG.supplierA] },
    call: (tx, a) =>
      transitionSubOrder(tx, a, {
        subOrderId: w.subPending,
        event: "cancel",
        reason: "Promjena plana nabavke",
      }),
  },
  {
    action: "invoice.download",
    target: { owners: [ORG.buyerA] },
    call: (tx, a) => getInvoiceFile(tx, a, { orderId: w.orderA }),
  },
  {
    action: "payment.view",
    target: { owners: [ORG.buyerA] },
    call: (tx, a) => getOrderPayments(tx, a, { orderId: w.orderA }),
  },

  // ── Contracts
  {
    action: "agreement.request",
    target: "context",
    call: (tx, a) => requestAgreement(tx, a, { supplierOrgId: ORG.supplierA }),
    deviations: {
      buyerAOwner: {
        outcome: "conflict",
        why: "buyer A already has an open (requested) contract with supplier A — one per pair, after the permission",
      },
      buyerAMember: {
        outcome: "conflict",
        why: "the same organization A, the same open contract",
      },
    },
  },
  {
    action: "agreement.accept",
    target: { owners: [ORG.buyerA, ORG.supplierA] },
    call: (tx, a) => acceptAgreement(tx, a, { agreementId: w.requestedAB }),
  },
  {
    action: "agreement.reject",
    target: { owners: [ORG.buyerA, ORG.supplierA] },
    call: (tx, a) => rejectAgreement(tx, a, { agreementId: w.requestedAB }),
  },
  {
    action: "agreement.end",
    target: { owners: [ORG.buyerA, ORG.supplierB] },
    call: (tx, a) => endAgreement(tx, a, { agreementId: w.activeAB }),
    deviations: {
      supplierAMember: {
        outcome: "forbidden",
        why: "the role is checked before the contract is looked up: a member gets 403 for ANY id, existing or not, so nothing about the contract leaks (next test)",
      },
    },
  },
  {
    action: "agreement.view",
    target: { owners: [ORG.buyerA, ORG.supplierA] },
    call: (tx, a) => getAgreement(tx, a, { agreementId: w.requestedAB }),
  },

  // ── Ledger and commission (supplier A has a positive balance: an adjustment of +100,00 €)
  {
    action: "ledger.view",
    label: "own ledger (getOwnLedger)",
    target: "context",
    call: (tx, a) => getOwnLedger(tx, a),
    deviations: {
      platform: {
        outcome: "not_found",
        why: "the platform has no ledger of its own; it reads a supplier's with getSupplierLedger (the next case)",
      },
    },
  },
  {
    action: "ledger.view",
    label: "a supplier's ledger (getSupplierLedger)",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) => getSupplierLedger(tx, a, { supplierId: ORG.supplierA }),
  },
  {
    action: "ledger.recordPayout",
    target: "context",
    call: (tx, a) =>
      recordPayout(tx, a, { supplierId: ORG.supplierA, amountCents: 100 }),
  },
  {
    action: "ledger.recordAdjustment",
    target: "context",
    call: (tx, a) =>
      recordAdjustment(tx, a, {
        supplierId: ORG.supplierA,
        amountCents: -100,
        description: "Ispravka",
      }),
  },
  {
    action: "ledger.recordCommissionPayment",
    target: "context",
    call: (tx, a) =>
      recordCommissionPayment(tx, a, {
        supplierId: ORG.supplierB,
        amountCents: 100,
      }),
  },
  {
    action: "member.list",
    target: "context",
    call: (tx, a) => listMembers(tx, a),
  },
  {
    action: "member.invite",
    label: "into the actor's own company (inviteMember)",
    target: "context",
    call: (tx, a) =>
      inviteMember(tx, a, {
        name: "Nova Koleginica",
        email: `az-invite-${run}@example.test`,
      }),
  },
  {
    action: "member.cancelInvitation",
    label: "buyer A's open invitation",
    target: { owners: [ORG.buyerA] },
    call: (tx, a) => cancelInvitation(tx, a, { userId: w.invitedA }),
    deviations: {
      platform: {
        outcome: "not_found",
        why: "an invitation belongs to one company: the platform's owner manages the platform's own members only (ADR 020; Better Auth's tables have no RLS, the service filters by the actor's company)",
      },
      supplierAMember: {
        outcome: "forbidden",
        why: "the role (owner only) is checked before the user is looked up: a member gets 403 for ANY id, existing or not, so nothing about another company's users leaks",
      },
    },
  },
  {
    action: "rfq.create",
    label: "send an RFQ for buyer A's location (createRfq)",
    target: { owners: [ORG.buyerA] },
    call: (tx, a) =>
      createRfq(tx, a, {
        title: "Stolice",
        quantity: 20,
        unit: "piece",
        quotesDueOn: inDays(7),
        deliveryLocationId: w.locationA,
        supplierOrgIds: [ORG.supplierA],
      }),
  },
  {
    action: "rfq.create",
    label: "the suppliers to invite (listRfqSuppliers)",
    target: "context",
    call: (tx, a) => listRfqSuppliers(tx, a),
  },
  {
    action: "rfq.view",
    label: "one RFQ (getRfq): the buyer and the invited supplier",
    target: { owners: [ORG.buyerA, ORG.supplierA] },
    call: (tx, a) => getRfq(tx, a, { rfqId: w.rfqA }),
  },
  {
    action: "rfq.view",
    label: "the list (listRfqs)",
    target: "context",
    call: (tx, a) => listRfqs(tx, a),
  },
  {
    action: "rfq.close",
    target: { owners: [ORG.buyerA] },
    call: (tx, a) => closeRfq(tx, a, { rfqId: w.rfqA }),
  },
  {
    action: "rfqQuote.submit",
    label: "an invited supplier quotes (supplier B is not invited)",
    target: { owners: [ORG.supplierA] },
    call: (tx, a) =>
      submitRfqQuote(tx, a, {
        rfqId: w.rfqA,
        unitPriceCents: 15_900,
        vatRateBps: 2100,
        leadTimeDays: 7,
        validUntil: inDays(30),
      }),
  },
  {
    action: "commission.report",
    target: "context",
    call: (tx, a) => listSupplierBalances(tx, a),
  },
  {
    action: "settings.update",
    target: "context",
    call: (tx, a) => setDefaultCommissionRate(tx, a, { rateBps: 900 }),
  },
];

/** In PERMISSIONS and the document, but no service exists yet — nothing to call. */
const NOT_BUILT: Record<string, string> = {
  "supplier.suspend": "no service yet (admin supplier management)",
  "supplier.reinstate": "no service yet (admin supplier management)",
  "supplier.setCommissionOverride": "no service yet",
  "product.moderate": "no service yet (stretch)",
  "attribute.create": "no service yet (attributes come from the seed)",
  "attribute.update": "no service yet",
  "attribute.deactivate": "no service yet",
  "auditLog.view": "no service yet (no audit screen)",
  "jobs.view": "no service yet (no jobs screen)",
  "jobs.retry": "no service yet (no jobs screen)",
  // S7: stub services until S7-B1 part 2; their cases come with the real ones.
};

/** Tested elsewhere at the service level, with a reason it is not repeated here. */
const COVERED_ELSEWHERE: Record<string, string> = {
  "catalogue.search":
    "search-products.test.ts: every actor may search; what each one sees (visibility) is tested there against a real Meilisearch",
  "checkout.placeOrder":
    "place-order.test.ts: placeOrder takes the actor, not a transaction (the stock check is an external call before it, rule 11), so it cannot run in a rolled-back transaction; suppliers and the platform → not found there",
  "rfqQuote.accept":
    "rfq.test.ts: acceptRfqQuote takes the actor, like placeOrder (the card payment starts after its transaction commits), so it cannot run in a rolled-back transaction; a buyer member accepts there, a supplier, another buyer and the platform → not found",
  "payment.payByCard":
    "pay-order.test.ts: payOrder calls the gateway after its transaction commits; suppliers and the platform → not found there, another buyer's order in place-order.test.ts",
};

// ── Running one call ────────────────────────────────────────────────────────────────────────────
class Rollback extends Error {}

/** How the call ended, in a transaction that is always rolled back. */
async function attempt(c: Case, a: Actor): Promise<ServiceOutcome> {
  let outcome: ServiceOutcome | undefined;
  try {
    await withTx(a, async (tx) => {
      outcome = await outcomeOf(() => c.call(tx, a));
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  return outcome!;
}

function expected(c: Case, who: Who): ServiceOutcome {
  const deviation = c.deviations?.[who];
  if (deviation) return deviation.outcome;
  const a = WHO[who];
  const cell = documented.get(c.action);
  if (cell === undefined)
    throw new Error(`${c.action} is not in permission-matrix.md`);
  const kind =
    c.target === "context"
      ? "none"
      : c.target.owners.includes(a.orgId)
        ? "own"
        : "foreign";
  const outcome = expectedOutcome(parseAllowed(cell), a, kind);
  return outcome === "allow" ? "allowed" : outcome;
}

// ── Fixtures ────────────────────────────────────────────────────────────────────────────────────
beforeAll(async () => {
  // ai.suggestAttributes and search.naturalLanguage refuse everyone while AI is off (the default); on here, so the
  // cases show the permission.
  vi.stubEnv("AI_ENABLED", "true");
  const now = new Date();
  const people = Object.values(WHO);
  await owner.insert(schema.user).values(
    people.map((p) => ({
      id: p.userId,
      name: p.userId,
      email: `${p.userId.toLowerCase()}@example.test`,
    })),
  );
  await owner
    .insert(schema.organization)
    .values(orgIds.map((id) => ({ id, name: id, slug: id, createdAt: now })));
  await owner.insert(schema.member).values(
    people.map((p) => ({
      id: `m_${p.userId}`,
      organizationId: p.orgId,
      userId: p.userId,
      role: p.role,
      createdAt: now,
    })),
  );
  await owner.insert(orgProfiles).values(
    orgIds.map((org) => ({
      organizationId: org,
      type: orgTypeOf(org),
      status: "approved" as const,
      legalName: `Firma ${org}`,
      taxId: taxIds.get(org)!,
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${org.toLowerCase()}@example.test`,
    })),
  );
  await owner
    .insert(schema.supplierProfiles)
    .values(
      [ORG.supplierA, ORG.supplierB].map((org) => ({ organizationId: org })),
    );
  await owner.transaction((tx) => seedSettings(tx)); // VAT rates; idempotent

  const path = `taz_${run}`;
  const [root] = await owner
    .insert(categories)
    .values({ parentId: null, path, slug: path, name: `Az ${run}`, depth: 1 })
    .returning({ id: categories.id });
  w.rootId = root!.id;
  const [leaf] = await owner
    .insert(categories)
    .values({
      parentId: w.rootId,
      path: `${path}.leaf`,
      slug: `${path}-leaf`,
      name: `List ${run}`,
      depth: 2,
    })
    .returning({ id: categories.id });
  w.leafId = leaf!.id;

  const [aiRequest] = await owner
    .insert(schema.aiRequests)
    .values({
      orgId: ORG.supplierA,
      requestedByUserId: WHO.supplierAMember.userId,
      kind: "attribute_suggestion",
      categoryId: w.leafId,
      inputText: "Tacna od nerđajućeg čelika, 40 x 30 cm.",
    })
    .returning({ id: schema.aiRequests.id });
  w.aiRequestA = aiRequest!.id;
  const [aiSearch] = await owner
    .insert(schema.aiRequests)
    .values({
      orgId: ORG.buyerA,
      requestedByUserId: WHO.buyerAOwner.userId,
      kind: "search_interpretation",
      inputText: "nerđajuća kolica do 200 eura",
    })
    .returning({ id: schema.aiRequests.id });
  w.aiSearchA = aiSearch!.id;

  const [product] = await owner
    .insert(products)
    .values({
      supplierOrgId: ORG.supplierA,
      categoryId: w.leafId,
      sku: `AZ-A-${run}`,
      name: "Poslužavnik",
      basePriceCents: 1000,
      vatRateBps: 2100,
      attributes: {},
    })
    .returning({ id: products.id });
  w.productA = product!.id;

  w.imageA = randomUUID();
  await owner.insert(productImages).values({
    id: w.imageA,
    productId: w.productA,
    supplierOrgId: ORG.supplierA,
    position: 0,
    originalKey: productOriginalKey(w.imageA),
    contentType: "image/jpeg",
    sizeBytes: 100,
    status: "ready",
    width: 800,
    height: 600,
  });

  const [location] = await owner
    .insert(schema.buyerLocations)
    .values({ organizationId: ORG.buyerA, ...locationInput, isDefault: false })
    .returning({ id: schema.buyerLocations.id });
  w.locationA = location!.id;

  const [active] = await owner
    .insert(products)
    .values({
      supplierOrgId: ORG.supplierA,
      categoryId: w.leafId,
      sku: `AZ-ACT-${run}`,
      name: "Bokal za vodu",
      status: "active",
      basePriceCents: 800,
      vatRateBps: 2100,
      attributes: {},
    })
    .returning({ id: products.id });
  w.productActive = active!.id;
  const [cart] = await owner
    .insert(carts)
    .values({ buyerOrgId: ORG.buyerA })
    .returning({ id: carts.id });
  await owner.insert(cartItems).values({
    cartId: cart!.id,
    buyerOrgId: ORG.buyerA,
    productId: w.productActive,
    quantity: 1,
    unitPriceCentsSeen: 800,
    addedByUserId: WHO.buyerAOwner.userId,
  });

  // Buyer A's orders with supplier A, one per status the transitions start from (a sub-order per supplier and order):
  // direct only, so no card payment. orderA is the pending one, with a pro-forma.
  const buyerSnapshot = {
    legal_name: `Firma ${ORG.buyerA}`,
    tax_id: taxIds.get(ORG.buyerA)!,
    vat_number: null,
    address_line: "Ulica 1",
    city: "Podgorica",
    postal_code: "81000",
    country: "ME",
  };
  const deliverySnapshot = {
    label: "Kuhinja",
    address_line: "Ulica 1",
    city: "Podgorica",
    postal_code: "81000",
    country: "ME",
    contact_name: null,
    contact_phone: null,
  };
  const money = { netCents: 10_000, vatCents: 2_100, grossCents: 12_100 };
  const statuses = ["pending", "confirmed", "shipped"] as const;
  const orderIds = statuses.map(() => randomUUID());
  const subIds = statuses.map(() => randomUUID());
  w.orderA = orderIds[0]!;
  w.subPending = subIds[0]!;
  w.subConfirmed = subIds[1]!;
  w.subShipped = subIds[2]!;
  await owner.insert(orders).values(
    statuses.map((_, i) => ({
      id: orderIds[i]!,
      number: `ORD-2026-AZ${run}${i}`,
      buyerOrgId: ORG.buyerA,
      placedByUserId: WHO.buyerAOwner.userId,
      idempotencyKey: randomUUID(),
      requestHash: "test",
      paymentStatus: "not_applicable" as const,
      buyerSnapshot,
      deliverySnapshot,
      ...money,
    })),
  );
  await owner.insert(subOrders).values(
    statuses.map((status, i) => ({
      id: subIds[i]!,
      orderId: orderIds[i]!,
      number: `ORD-2026-AZ${run}${i}-1`,
      buyerOrgId: ORG.buyerA,
      supplierOrgId: ORG.supplierA,
      mode: "direct" as const,
      status,
      orderPaymentStatus: "not_applicable" as const,
      buyerSnapshot,
      deliverySnapshot,
      ...money,
      commissionBps: 800,
      commissionCents: 800,
    })),
  );
  await owner.insert(proformaInvoices).values({
    orderId: w.orderA,
    buyerOrgId: ORG.buyerA,
    issuerSnapshot: {},
    buyerSnapshot,
    contentSnapshot: {},
    vatBreakdown: [],
    ...money,
    dueDate: "2026-12-13",
    version: 1,
    number: `PF-2026-AZ${run}`,
    paymentReference: "2026000099",
  });

  const [requested] = await owner
    .insert(supplierAgreements)
    .values({
      buyerOrgId: ORG.buyerA,
      supplierOrgId: ORG.supplierA,
      requestedByUserId: WHO.buyerAOwner.userId,
    })
    .returning({ id: supplierAgreements.id });
  w.requestedAB = requested!.id;
  const [activeContract] = await owner
    .insert(supplierAgreements)
    .values({
      buyerOrgId: ORG.buyerA,
      supplierOrgId: ORG.supplierB,
      status: "active",
      requestedByUserId: WHO.buyerAOwner.userId,
      decidedByUserId: WHO.supplierBOwner.userId,
      decidedAt: now,
    })
    .returning({ id: supplierAgreements.id });
  w.activeAB = activeContract!.id;
  await owner.insert(supplierAgreements).values({
    buyerOrgId: ORG.buyerC,
    supplierOrgId: ORG.supplierA,
    status: "active",
    requestedByUserId: WHO.buyerAOwner.userId,
    decidedByUserId: WHO.supplierAOwner.userId,
    decidedAt: now,
  });

  // A owes nothing (the platform owes it: payouts pass), B owes commission (commission payments pass, #256).
  await owner.insert(ledgerEntries).values([
    {
      supplierOrgId: ORG.supplierA,
      type: "adjustment",
      amountCents: 10_000,
      description: "Početno stanje (test)",
      createdByUserId: WHO.platform.userId,
    },
    {
      supplierOrgId: ORG.supplierB,
      type: "adjustment",
      amountCents: -500,
      description: "Dug za proviziju (test)",
      createdByUserId: WHO.platform.userId,
    },
  ]);

  w.importA = randomUUID();
  await owner.insert(csvImports).values({
    id: w.importA,
    supplierOrgId: ORG.supplierA,
    categoryId: w.leafId,
    createdByUserId: WHO.supplierAOwner.userId,
    fileKey: csvImportKey(w.importA),
    filename: "ponuda.csv",
    status: "validated",
    totalRows: 1,
    validRows: 1,
  });

  // S5: buyer A's open RFQ, supplier A invited (supplier B is not).
  const [rfq] = await owner
    .insert(schema.rfqRequests)
    .values({
      number: `RFQ-T-${run}`,
      buyerOrgId: ORG.buyerA,
      createdByUserId: WHO.buyerAOwner.userId,
      buyerName: `Firma ${ORG.buyerA}`,
      deliveryLocationId: w.locationA,
      deliveryCity: "Bar",
      title: "Kolica",
      quantity: 10,
      unit: "piece",
      quotesDueOn: "2099-12-31",
    })
    .returning({ id: schema.rfqRequests.id });
  w.rfqA = rfq!.id;
  await owner.insert(schema.rfqInvitations).values({
    rfqId: w.rfqA,
    supplierOrgId: ORG.supplierA,
    buyerOrgId: ORG.buyerA,
    supplierName: `Firma ${ORG.supplierA}`,
  });
  // An invited colleague of buyer A: a user without a password and a `member` row (S7-B1).
  await owner.insert(schema.user).values({
    id: w.invitedA,
    name: "Pozvana Koleginica",
    email: `az-invited-${run}@example.test`,
  });
  await owner.insert(schema.member).values({
    id: `m_${w.invitedA}`,
    organizationId: ORG.buyerA,
    userId: w.invitedA,
    role: "member",
    createdAt: now,
  });
});

afterAll(async () => {
  for (const table of ["rfq_quotes", "rfq_invitations", "rfq_requests"]) {
    await owner.execute(
      sql`delete from ${sql.identifier(table)} where buyer_org_id = ${ORG.buyerA}`,
    );
  }
  await owner
    .delete(ledgerEntries)
    .where(inArray(ledgerEntries.supplierOrgId, orgIds));
  await owner
    .delete(supplierAgreements)
    .where(inArray(supplierAgreements.buyerOrgId, orgIds));
  await owner
    .delete(proformaInvoices)
    .where(inArray(proformaInvoices.buyerOrgId, orgIds));
  await owner
    .delete(subOrderEvents)
    .where(inArray(subOrderEvents.buyerOrgId, orgIds));
  await owner
    .delete(orderPayments)
    .where(inArray(orderPayments.buyerOrgId, orgIds));
  await owner.delete(subOrders).where(inArray(subOrders.buyerOrgId, orgIds));
  await owner.delete(orders).where(inArray(orders.buyerOrgId, orgIds));
  await owner.delete(cartItems).where(inArray(cartItems.buyerOrgId, orgIds));
  await owner.delete(carts).where(inArray(carts.buyerOrgId, orgIds));
  await owner
    .delete(csvImports)
    .where(inArray(csvImports.supplierOrgId, orgIds));
  await owner
    .delete(schema.aiRequests)
    .where(inArray(schema.aiRequests.orgId, orgIds));
  await owner
    .delete(productImages)
    .where(inArray(productImages.supplierOrgId, orgIds));
  await owner.delete(products).where(inArray(products.supplierOrgId, orgIds));
  await owner
    .delete(schema.buyerLocations)
    .where(inArray(schema.buyerLocations.organizationId, orgIds));
  await owner.execute(
    sql`delete from categories where path <@ ${`taz_${run}`}::ltree and depth = 2`,
  );
  await owner.execute(
    sql`delete from categories where path = ${`taz_${run}`}::ltree`,
  );
  await owner
    .delete(schema.supplierProfiles)
    .where(inArray(schema.supplierProfiles.organizationId, orgIds));
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.member)
    .where(inArray(schema.member.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner
    .delete(schema.user)
    .where(
      inArray(schema.user.id, [
        ...Object.values(WHO).map((p) => p.userId),
        w.invitedA,
      ]),
    );
  await ownerPool.end();
  await stopWebBoss(); // the services enqueue jobs (rolled back with their transaction)
  await closeDb();
});

// ── The tests ───────────────────────────────────────────────────────────────────────────────────
describe("authorization matrix, service level", () => {
  it("every action of PERMISSIONS has a case — or is listed as not built / covered elsewhere, with a reason", () => {
    const inScope = Object.keys(PERMISSIONS);
    const cased = new Set(CASES.map((c) => c.action));
    const missing = inScope.filter(
      (name) =>
        !cased.has(name as Action) &&
        !(name in NOT_BUILT) &&
        !(name in COVERED_ELSEWHERE),
    );
    expect(missing).toEqual([]);
    // A listed action that has a case after all, or that no longer exists, is a stale entry.
    for (const name of [
      ...Object.keys(NOT_BUILT),
      ...Object.keys(COVERED_ELSEWHERE),
    ]) {
      expect(Object.hasOwn(PERMISSIONS, name)).toBe(true);
      expect(cased.has(name as Action)).toBe(false);
    }
  });

  it.each(
    CASES.map(
      (c) => [c.label ? `${c.action} — ${c.label}` : c.action, c] as const,
    ),
  )("%s: each actor gets what the document says", async (_action, c) => {
    const actual: Partial<Record<Who, ServiceOutcome>> = {};
    const want: Partial<Record<Who, ServiceOutcome>> = {};
    for (const who of everybody) {
      actual[who] = await attempt(c, WHO[who]);
      want[who] = expected(c, who);
    }
    expect(actual).toEqual(want);
  });

  it("the two deviations leak nothing: B's remove leaves A's line; a member's 403 is the same for a made-up id", async () => {
    await withTx(WHO.buyerBOwner, (tx) =>
      removeCartItem(tx, WHO.buyerBOwner, { productId: w.productActive }),
    );
    const lines = await owner
      .select({ quantity: cartItems.quantity })
      .from(cartItems)
      .where(inArray(cartItems.buyerOrgId, [ORG.buyerA]));
    expect(lines).toEqual([{ quantity: 1 }]);

    const member = WHO.supplierAMember;
    for (const agreementId of [w.activeAB, randomUUID()]) {
      expect(
        await outcomeOf(() =>
          withTx(member, (tx) => endAgreement(tx, member, { agreementId })),
        ),
      ).toBe("forbidden");
    }
  });

  it("a foreign actor's denial is about the resource, not a broken call: the owner of the resource is allowed", () => {
    // Guards against a case that is denied for everybody (a wrong id would pass every "not found" check).
    for (const c of CASES.filter((c) => c.target !== "context")) {
      const owners = everybody.filter(
        (who) =>
          c.target !== "context" && c.target.owners.includes(WHO[who].orgId),
      );
      expect(owners.some((who) => expected(c, who) === "allowed")).toBe(true);
    }
  });
});
