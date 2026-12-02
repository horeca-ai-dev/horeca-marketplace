import { describe, expect, it } from "vitest";
import { listSubOrdersSchema } from "@/lib/schemas/order";
import {
  SUB_ORDER_PAGE_SIZE,
  readSubOrderListQuery,
} from "./sub-order-list-query";

const SUB_ORDER_ID = "00000000-0000-4000-8000-000000000001";

describe("readSubOrderListQuery", () => {
  it("is the default list without parameters", () => {
    expect(readSubOrderListQuery({})).toEqual({
      input: {
        status: undefined,
        mode: undefined,
        page: 1,
        pageSize: SUB_ORDER_PAGE_SIZE,
      },
      filtered: false,
      openId: null,
    });
  });

  it("reads the filters, the page and the open row", () => {
    const query = readSubOrderListQuery({
      status: "pending",
      mode: "direct",
      page: "3",
      open: SUB_ORDER_ID,
    });
    expect(query.input).toEqual({
      status: "pending",
      mode: "direct",
      page: 3,
      pageSize: SUB_ORDER_PAGE_SIZE,
    });
    expect(query.filtered).toBe(true);
    expect(query.openId).toBe(SUB_ORDER_ID);
  });

  it("drops values the schema does not know instead of failing the page", () => {
    const query = readSubOrderListQuery({
      status: "lost",
      mode: "cash",
      page: "-2",
    });
    expect(query.input).toMatchObject({
      status: undefined,
      mode: undefined,
      page: 1,
    });
    expect(query.filtered).toBe(false);
    expect(readSubOrderListQuery({ page: "2.5" }).input.page).toBe(1);
    expect(readSubOrderListQuery({ page: "abc" }).input.page).toBe(1);
  });

  it("takes the first of repeated parameters", () => {
    const query = readSubOrderListQuery({ status: ["shipped", "pending"] });
    expect(query.input.status).toBe("shipped");
  });

  it("passes the open id on unchecked: the query answers NotFound for a bad one", () => {
    expect(readSubOrderListQuery({ open: "not-a-uuid" }).openId).toBe(
      "not-a-uuid",
    );
    expect(readSubOrderListQuery({ open: "" }).openId).toBeNull();
  });

  it("always gives input the domain's schema accepts", () => {
    const { input } = readSubOrderListQuery({
      status: "delivered",
      mode: "platform",
      page: "2",
    });
    expect(listSubOrdersSchema.safeParse(input).success).toBe(true);
  });
});
