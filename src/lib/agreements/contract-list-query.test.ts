import { describe, expect, it } from "vitest";
import { listAgreementsSchema } from "@/lib/schemas/agreement";
import {
  CONTRACT_PAGE_SIZE,
  readContractListQuery,
} from "./contract-list-query";

const CONTRACT_ID = "00000000-0000-4000-8000-000000000001";

describe("readContractListQuery", () => {
  it("is the default list without parameters", () => {
    expect(readContractListQuery({})).toEqual({
      input: { status: undefined, page: 1, pageSize: CONTRACT_PAGE_SIZE },
      filtered: false,
      openId: null,
    });
  });

  it("reads the filter, the page and the open row", () => {
    const query = readContractListQuery({
      status: "active",
      page: "3",
      open: CONTRACT_ID,
    });
    expect(query.input).toEqual({
      status: "active",
      page: 3,
      pageSize: CONTRACT_PAGE_SIZE,
    });
    expect(query.filtered).toBe(true);
    expect(query.openId).toBe(CONTRACT_ID);
  });

  it("drops values the schema does not know instead of failing the page", () => {
    // `none` is a cart state, not a contract status.
    const query = readContractListQuery({ status: "none", page: "-2" });
    expect(query.input).toMatchObject({ status: undefined, page: 1 });
    expect(query.filtered).toBe(false);
    expect(readContractListQuery({ page: "2.5" }).input.page).toBe(1);
    expect(readContractListQuery({ page: "abc" }).input.page).toBe(1);
  });

  it("takes the first of repeated parameters", () => {
    const query = readContractListQuery({ status: ["ended", "active"] });
    expect(query.input.status).toBe("ended");
  });

  it("passes the open id on unchecked: the query answers NotFound for a bad one", () => {
    expect(readContractListQuery({ open: "not-a-uuid" }).openId).toBe(
      "not-a-uuid",
    );
    expect(readContractListQuery({ open: "" }).openId).toBeNull();
  });

  it("always gives input the domain's schema accepts", () => {
    const { input } = readContractListQuery({ status: "requested", page: "2" });
    expect(listAgreementsSchema.safeParse(input).success).toBe(true);
  });
});
