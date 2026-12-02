import { describe, expect, it } from "vitest";
import { listOrdersSchema } from "@/lib/schemas/order";
import { ORDER_PAGE_SIZE, readOrderListQuery } from "./order-list-query";

const ORDER_ID = "00000000-0000-4000-8000-000000000001";

describe("readOrderListQuery", () => {
  it("is the default list without parameters", () => {
    expect(readOrderListQuery({})).toEqual({
      input: { status: undefined, page: 1, pageSize: ORDER_PAGE_SIZE },
      filtered: false,
      openId: null,
    });
  });

  it("reads the filter, the page and the open row", () => {
    const query = readOrderListQuery({
      status: "completed",
      page: "3",
      open: ORDER_ID,
    });
    expect(query.input).toEqual({
      status: "completed",
      page: 3,
      pageSize: ORDER_PAGE_SIZE,
    });
    expect(query.filtered).toBe(true);
    expect(query.openId).toBe(ORDER_ID);
  });

  it("drops values the schema does not know instead of failing the page", () => {
    // `pending` is a sub-order status, not an order status.
    const query = readOrderListQuery({ status: "pending", page: "-2" });
    expect(query.input).toMatchObject({ status: undefined, page: 1 });
    expect(query.filtered).toBe(false);
    expect(readOrderListQuery({ page: "2.5" }).input.page).toBe(1);
    expect(readOrderListQuery({ page: "abc" }).input.page).toBe(1);
  });

  it("takes the first of repeated parameters", () => {
    const query = readOrderListQuery({ status: ["cancelled", "completed"] });
    expect(query.input.status).toBe("cancelled");
  });

  it("passes the open id on unchecked: the query answers NotFound for a bad one", () => {
    expect(readOrderListQuery({ open: "not-a-uuid" }).openId).toBe(
      "not-a-uuid",
    );
    expect(readOrderListQuery({ open: "" }).openId).toBeNull();
  });

  it("always gives input the domain's schema accepts", () => {
    const { input } = readOrderListQuery({ status: "in_progress", page: "2" });
    expect(listOrdersSchema.safeParse(input).success).toBe(true);
  });
});
