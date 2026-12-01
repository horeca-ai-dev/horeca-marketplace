/**
 * DESIGN.md "Copy": the formal "Vi" is capitalised (Vi, Vas, Vam, Vaš …) in everything users read — the UI and the
 * e-mails, which share one catalogue. This walks every text, so a new or edited message with a lower-case form fails
 * here instead of in a review.
 */
import { describe, expect, it } from "vitest";
import messages from "../../messages/sr-Latn-ME.json";

/** Every form of the formal pronoun, lower case, as a whole word (letters on neither side, Unicode-aware). */
const LOWER_CASE_POLITE =
  /(?<!\p{L})(vi|vas|vam|vama|vaš|vaša|vaše|vašu|vašeg|vašega|vašem|vašoj|vašim|vaših|vašom|vašima)(?!\p{L})/u;

function texts(node: unknown, path: string, out: [string, string][]) {
  if (typeof node === "string") out.push([path, node]);
  else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      texts(value, path ? `${path}.${key}` : key, out);
    }
  }
  return out;
}

describe("the formal Vi is capitalised (DESIGN.md)", () => {
  it("no message uses a lower-case vi / vas / vam / vaš …", () => {
    const offenders = texts(messages, "", [])
      .filter(([, text]) => LOWER_CASE_POLITE.test(text))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it("the check finds the forms it should, and leaves other words alone", () => {
    for (const text of [
      "za vaš nalog",
      "od vas direktno",
      "vi mu fakturišete",
      "dobavljač vam fakturiše",
      "sa vašom firmom",
      "(vaše)",
    ]) {
      expect(LOWER_CASE_POLITE.test(text), text).toBe(true);
    }
    for (const text of [
      "za Vaš nalog",
      "Vi mu fakturišete",
      "Vam",
      "vidite",
      "javi",
      "uvijek",
      "Ivana",
      "vasa",
      "provizija",
    ]) {
      expect(LOWER_CASE_POLITE.test(text), text).toBe(false);
    }
  });
});
