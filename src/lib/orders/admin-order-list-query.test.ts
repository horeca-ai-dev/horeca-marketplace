import { describe, expect, it } from "vitest";
import { listOrdersSchema } from "@/lib/schemas/order";
import {
  ADMIN_ORDER_PAGE_SIZE,
  readAdminOrderListQuery,
} from "./admin-order-list-query";

const ORDER_ID = "00000000-0000-4000-8000-000000000001";

describe("readAdminOrderListQuery", () => {
  it("is the default list without parameters", () => {
    expect(readAdminOrderListQuery({})).toEqual({
      input: {
        status: undefined,
        paymentStatus: undefined,
        page: 1,
        pageSize: ADMIN_ORDER_PAGE_SIZE,
      },
      filtered: false,
      openId: null,
    });
  });

  it("reads both filters, the page and the open row", () => {
    const query = readAdminOrderListQuery({
      status: "in_progress",
      payment: "unpaid",
      page: "3",
      open: ORDER_ID,
    });
    expect(query.input).toEqual({
      status: "in_progress",
      paymentStatus: "unpaid",
      page: 3,
      pageSize: ADMIN_ORDER_PAGE_SIZE,
    });
    expect(query.filtered).toBe(true);
    expect(query.openId).toBe(ORDER_ID);
  });

  it("one filter alone is filtered too", () => {
    expect(
      readAdminOrderListQuery({ payment: "not_applicable" }).filtered,
    ).toBe(true);
    expect(readAdminOrderListQuery({ status: "cancelled" }).filtered).toBe(
      true,
    );
  });

  it("drops values the schema does not know instead of failing the page", () => {
    // `pending` is a sub-order / card payment status, not an order or order payment status.
    const query = readAdminOrderListQuery({
      status: "pending",
      payment: "pending",
      page: "-2",
    });
    expect(query.input).toMatchObject({
      status: undefined,
      paymentStatus: undefined,
      page: 1,
    });
    expect(query.filtered).toBe(false);
    expect(readAdminOrderListQuery({ page: "2.5" }).input.page).toBe(1);
  });

  it("takes the first of repeated parameters", () => {
    const query = readAdminOrderListQuery({ payment: ["paid", "unpaid"] });
    expect(query.input.paymentStatus).toBe("paid");
  });

  it("passes the open id on unchecked: the query answers NotFound for a bad one", () => {
    expect(readAdminOrderListQuery({ open: "not-a-uuid" }).openId).toBe(
      "not-a-uuid",
    );
    expect(readAdminOrderListQuery({ open: "" }).openId).toBeNull();
  });

  it("always gives input the domain's schema accepts", () => {
    const { input } = readAdminOrderListQuery({
      status: "completed",
      payment: "refund_due",
      page: "2",
    });
    expect(listOrdersSchema.safeParse(input).success).toBe(true);
  });
});
