import { describe, expect, it } from "vitest";
import {
  orderPaymentStatus,
  orderStatus,
  subOrderStatus,
  supplierSubmission,
} from "@/server/db/schema";
import {
  getOrderSchema,
  getSubOrderSchema,
  listOrdersSchema,
  listSubOrdersSchema,
  ORDER_PAYMENT_STATUSES,
  ORDER_STATUSES,
  SUB_ORDER_STATUSES,
  SUPPLIER_SUBMISSIONS,
} from "./order";

const uuid = "11111111-1111-4111-8111-111111111111";

describe("order schemas", () => {
  it("the status lists are exactly the database enums", () => {
    expect([...ORDER_STATUSES]).toEqual(orderStatus.enumValues);
    expect([...ORDER_PAYMENT_STATUSES]).toEqual(orderPaymentStatus.enumValues);
    expect([...SUB_ORDER_STATUSES]).toEqual(subOrderStatus.enumValues);
    expect([...SUPPLIER_SUBMISSIONS]).toEqual(supplierSubmission.enumValues);
  });

  it("lists: page 1 of 25 by default; page ≥ 1, page size 1–100", () => {
    for (const schema of [listOrdersSchema, listSubOrdersSchema]) {
      expect(schema.parse({})).toEqual({ page: 1, pageSize: 25 });
      expect(schema.safeParse({ page: 0 }).success).toBe(false);
      expect(schema.safeParse({ page: 1.5 }).success).toBe(false);
      expect(schema.safeParse({ pageSize: 0 }).success).toBe(false);
      expect(schema.safeParse({ pageSize: 101 }).success).toBe(false);
      expect(schema.safeParse({ pageSize: 100 }).success).toBe(true);
    }
  });

  it("lists filter by a known status (and sub-orders by mode) only", () => {
    expect(listOrdersSchema.parse({ status: "completed" }).status).toBe(
      "completed",
    );
    expect(listOrdersSchema.safeParse({ status: "pending" }).success).toBe(
      false,
    );
    expect(
      listSubOrdersSchema.parse({ status: "shipped", mode: "direct" }),
    ).toMatchObject({ status: "shipped", mode: "direct" });
    expect(listSubOrdersSchema.safeParse({ mode: "card" }).success).toBe(false);
    expect(listOrdersSchema.safeParse({ mode: "direct" }).success).toBe(false);
  });

  it("no organization in the input: unknown keys are rejected (rule 3)", () => {
    expect(listOrdersSchema.safeParse({ buyerOrgId: "org-b" }).success).toBe(
      false,
    );
    expect(
      listSubOrdersSchema.safeParse({ supplierOrgId: "org-s" }).success,
    ).toBe(false);
    expect(
      getOrderSchema.safeParse({ orderId: uuid, buyerOrgId: "org-b" }).success,
    ).toBe(false);
    expect(
      getSubOrderSchema.safeParse({ subOrderId: uuid, supplierOrgId: "org-s" })
        .success,
    ).toBe(false);
  });

  it("details take a UUID", () => {
    expect(getOrderSchema.parse({ orderId: uuid })).toEqual({ orderId: uuid });
    expect(
      getOrderSchema.safeParse({ orderId: "ORD-2026-000001" }).success,
    ).toBe(false);
    expect(getSubOrderSchema.parse({ subOrderId: uuid })).toEqual({
      subOrderId: uuid,
    });
    expect(getSubOrderSchema.safeParse({}).success).toBe(false);
  });
});
