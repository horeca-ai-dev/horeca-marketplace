import { describe, expect, it } from "vitest";
import { checkSuggestion } from "./output";
import { TRAY_DEFINITIONS } from "./testing";

describe("checkSuggestion", () => {
  it("keeps the valid values in the order of the definitions; nulls are left out, not counted", () => {
    expect(
      checkSuggestion(TRAY_DEFINITIONS, {
        dishwasher: true,
        weight_kg: 1.2,
        finish: "matte",
        note: null,
      }),
    ).toEqual({
      fields: [
        { key: "weight_kg", value: 1.2 },
        { key: "finish", value: "matte" },
        { key: "dishwasher", value: true },
      ],
      droppedCount: 0,
    });
  });

  it("drops and counts each value the attribute schema refuses, keeping the good ones", () => {
    expect(
      checkSuggestion(TRAY_DEFINITIONS, {
        weight_kg: 900, // above max 500
        finish: "chrome", // not an option
        dishwasher: "yes", // not a boolean
        note: "Rubovi zaobljeni",
      }),
    ).toEqual({
      fields: [{ key: "note", value: "Rubovi zaobljeni" }],
      droppedCount: 3,
    });
  });

  it("drops and counts unknown and inactive keys", () => {
    expect(
      checkSuggestion(TRAY_DEFINITIONS, {
        weight_kg: 2,
        old_flag: true,
        price_cents: 1,
        __proto__: { finish: "matte" },
      }),
    ).toEqual({ fields: [{ key: "weight_kg", value: 2 }], droppedCount: 2 });
  });

  it("an answer that is not an object → null", () => {
    for (const answer of [null, "matte", 3, [], [{ finish: "matte" }]]) {
      expect(checkSuggestion(TRAY_DEFINITIONS, answer)).toBeNull();
    }
  });
});
