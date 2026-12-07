import { describe, expect, it } from "vitest";
import { refsFooter, SCOPES } from "../commitlint.config.mjs";

// MR-F1: the commit-message rules of commitlint.config.mjs (the CLI itself is checked by the commit-msg hook and CI).
type Parsed = { type: string | null; scope: string | null; raw: string };
const parsed = (raw: string): Parsed => {
  const match = /^(\w+)(?:\(([^)]+)\))?:/.exec(raw);
  return { type: match?.[1] ?? null, scope: match?.[2] ?? null, raw };
};
const passes = (raw: string) => refsFooter(parsed(raw))[0];

describe("refs-footer", () => {
  it.each([
    "feat(cart): add\n\nWhy.\n\nRefs D15-B3\n",
    "docs: tick mr-f1\n\nRefs MR-F1\n",
    "fix(search): x\n\nRefs issue 289\n",
    "feat(cart): add\n\nRefs MR-F1\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n",
  ])("accepts a message with a Refs line: %j", (raw) => {
    expect(passes(raw)).toBe(true);
  });

  it.each([
    "feat(cart): add\n\nWhy.\n",
    "feat(cart): add\n\nRefs \n",
    "feat(cart): add\n\nSee Refs D15-B3 above.\n",
    "chore(lint): x\n",
  ])("rejects a message without one: %j", (raw) => {
    expect(passes(raw)).toBe(false);
  });

  it("exempts chore(deps) only", () => {
    expect(passes("chore(deps): bump x\n")).toBe(true);
    expect(passes("fix(deps): bump x\n")).toBe(false);
  });
});

describe("scope list", () => {
  it("has no duplicates and none of the merged synonyms", () => {
    expect(new Set(SCOPES).size).toBe(SCOPES.length);
    for (const merged of [
      "invoice",
      "specification",
      "form",
      "csv-import",
      "import",
    ]) {
      expect(SCOPES).not.toContain(merged);
    }
  });
});
