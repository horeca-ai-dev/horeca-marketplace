import { describe, expect, it } from "vitest";
import { listRfqsSchema } from "@/lib/schemas/rfq";
import { RFQ_PAGE_SIZE, readRfqListQuery } from "./list-query";

describe("readRfqListQuery", () => {
  it("is the default list without parameters", () => {
    expect(readRfqListQuery({})).toEqual({
      input: { status: undefined, page: 1, pageSize: RFQ_PAGE_SIZE },
      filtered: false,
    });
  });

  it("reads the filter and the page", () => {
    const query = readRfqListQuery({ status: "closed", page: "3" });
    expect(query.input).toEqual({
      status: "closed",
      page: 3,
      pageSize: RFQ_PAGE_SIZE,
    });
    expect(query.filtered).toBe(true);
  });

  it("drops values the schema does not know instead of failing the page", () => {
    // `expired` is a quote state, not an RFQ status.
    const query = readRfqListQuery({ status: "expired", page: "-2" });
    expect(query.input).toMatchObject({ status: undefined, page: 1 });
    expect(query.filtered).toBe(false);
    expect(readRfqListQuery({ page: "2.5" }).input.page).toBe(1);
    expect(readRfqListQuery({ page: "abc" }).input.page).toBe(1);
  });

  it("takes the first of a repeated parameter", () => {
    const query = readRfqListQuery({ status: ["open", "closed"], page: ["2"] });
    expect(query.input).toMatchObject({ status: "open", page: 2 });
  });

  it("always gives an input the domain's schema accepts", () => {
    for (const params of [
      {},
      { status: "open", page: "7" },
      { status: "x", page: "0" },
    ]) {
      expect(
        listRfqsSchema.safeParse(readRfqListQuery(params).input).success,
      ).toBe(true);
    }
  });
});
