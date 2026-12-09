/**
 * The hosted card page's inline script (D17-A3), run the way a browser runs it: as TEXT, in a context that has
 * nothing of Node or of our modules — first the pasted helpers alone, then the whole script against a small fake
 * page (only the handful of DOM calls the script makes). A real browser is NOT part of this test: the page was
 * rendered in headless Chromium by hand for D17-A3, and the E2E suite pays through it.
 */
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { cardInput } from "./gateway-card-input";
import {
  buildCardPageScript,
  CARD_INPUT_SOURCE,
  FILL_ATTRIBUTE,
  inlineJson,
  PAGE_IDS,
  type CardPageScriptConfig,
} from "./gateway-page-script";
import { TEST_CARDS } from "./gateway-types";

const config: CardPageScriptConfig = {
  testCards: {
    [TEST_CARDS.success]: "Test kartica — uspijeva",
    [TEST_CARDS.declined]: "Test kartica — odbija se",
  },
  errors: {
    name: { required: "name:required", too_short: "name:too_short" },
    card: {
      required: "card:required",
      incomplete: "card:incomplete",
      invalid: "card:invalid",
      not_test_card: "card:not_test_card",
    },
    expiry: {
      required: "exp:required",
      format: "exp:format",
      month: "exp:month",
      expired: "exp:expired",
    },
    cvc: { required: "cvc:required", length: "cvc:length" },
  },
  processing: "Obrađujemo plaćanje…",
  fill: { name: "Test Kupac", cvc: "123" },
};
const SCRIPT = buildCardPageScript(config);

type Listener = (event: FakeEvent) => void;
type FakeEvent = {
  inputType?: string;
  persisted?: boolean;
  prevented: boolean;
  preventDefault: () => void;
};

const event = (extra: Partial<FakeEvent> = {}): FakeEvent => {
  const made: FakeEvent = {
    prevented: false,
    preventDefault: () => {
      made.prevented = true;
    },
    ...extra,
  };
  return made;
};

/** As much of an element as the script touches. */
class FakeElement {
  value = "";
  textContent = "";
  hidden = false;
  disabled = false;
  readOnly = false;
  selectionStart: number | null = null;
  private readonly attributes = new Map<string, string>();
  private readonly listeners = new Map<string, Listener[]>();

  constructor(
    readonly id: string,
    private readonly page: FakePage,
  ) {}

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  setSelectionRange(start: number) {
    this.selectionStart = start;
  }
  focus() {
    this.page.focused = this.id;
  }
  fire(type: string, fired = event()) {
    for (const listener of this.listeners.get(type) ?? []) listener(fired);
    return fired;
  }
  /** The buyer types: the value is what the field holds after the key, the caret at its end. */
  type(value: string, inputType = "insertText") {
    this.value = value;
    this.selectionStart = value.length;
    this.fire("input", event({ inputType }));
  }
}

/** The card form as `gateway-page.ts` renders it: the ids, the hidden error boxes, two fill buttons. */
class FakePage {
  focused: string | null = null;
  readonly elements = new Map<string, FakeElement>();
  readonly fills: FakeElement[] = [];
  readonly window = new FakeElement("window", this);

  constructor(withForm = true) {
    if (!withForm) return;
    const ids = [
      PAGE_IDS.form,
      PAGE_IDS.submit,
      PAGE_IDS.status,
      PAGE_IDS.cardType,
      `${PAGE_IDS.card}-hint`,
      `${PAGE_IDS.cvc}-hint`,
    ];
    for (const field of [
      PAGE_IDS.name,
      PAGE_IDS.card,
      PAGE_IDS.expiry,
      PAGE_IDS.cvc,
    ])
      ids.push(field, `${field}-error`);
    for (const id of ids) this.elements.set(id, new FakeElement(id, this));
    for (const id of ids.filter((each) => each.endsWith("-error")))
      this.get(id).hidden = true;
    this.get(PAGE_IDS.submit).textContent = "Platite 12,00 €";
    for (const card of [TEST_CARDS.success, TEST_CARDS.declined]) {
      const fill = new FakeElement(`fill-${card}`, this);
      fill.hidden = true;
      fill.setAttribute(FILL_ATTRIBUTE, card);
      this.fills.push(fill);
    }
  }

  get(id: string) {
    const found = this.elements.get(id);
    if (!found) throw new Error(`no element ${id}`);
    return found;
  }

  run() {
    runInNewContext(SCRIPT, {
      document: {
        getElementById: (id: string) => this.elements.get(id) ?? null,
        querySelectorAll: () => this.fills,
      },
      window: this.window,
    });
    return this;
  }

  /** Types a complete, acceptable card. */
  fillIn(card = "4242424242424242") {
    this.get(PAGE_IDS.name).type("Ana Kovač");
    this.get(PAGE_IDS.card).type(card);
    this.get(PAGE_IDS.expiry).type("1299");
    this.get(PAGE_IDS.cvc).type("123");
  }

  errors() {
    return [PAGE_IDS.name, PAGE_IDS.card, PAGE_IDS.expiry, PAGE_IDS.cvc].map(
      (id) => {
        const box = this.get(`${id}-error`);
        return box.hidden ? null : box.textContent;
      },
    );
  }
}

describe("the helpers as the page carries them (pasted source, empty context)", () => {
  const pasted = runInNewContext(CARD_INPUT_SOURCE, {}) as typeof cardInput;
  const cards = Object.values(TEST_CARDS);
  const now = { year: 2026, month: 12 };
  const samples = [
    "",
    " ",
    "4",
    "5",
    "12",
    "123",
    "1226",
    "12/26",
    "13/27",
    "11/26",
    "4242 4242 4242 4242",
    "4242424242424241",
    "5555555555554444",
    "4000-0000-0000-3220",
    "Ana Kovač",
    "A",
  ];

  it("work when the runtime wrapped the nested functions in esbuild's __name helper (tsx, pnpm mock:dev)", () => {
    // What `tsx` makes of a nested function; the page must not depend on which tool ran our code.
    const wrapped = `(function () {
      var __name = function (fn) { return fn; };
      return (function () {
        var twice = __name(function (n) { return n * 2; }, "twice");
        return twice(21);
      })();
    })()`;
    expect(runInNewContext(wrapped, {})).toBe(42);
    expect(CARD_INPUT_SOURCE).toContain("var __name = function (fn)");
  });

  it("answer what the tested functions answer", () => {
    expect(Object.keys(pasted)).toEqual(Object.keys(cardInput));
    for (const value of samples) {
      expect([
        pasted.digitsOf(value),
        pasted.formatCardNumber(value),
        pasted.caretAfterDigits(value, 5),
        pasted.formatExpiry(value),
        pasted.formatExpiry(value, true),
        pasted.formatCvc(value),
        pasted.luhnValid(value),
        pasted.nameError(value),
        pasted.cardNumberError(value, cards),
        pasted.expiryError(value, now),
        pasted.cvcError(value),
      ]).toEqual([
        cardInput.digitsOf(value),
        cardInput.formatCardNumber(value),
        cardInput.caretAfterDigits(value, 5),
        cardInput.formatExpiry(value),
        cardInput.formatExpiry(value, true),
        cardInput.formatCvc(value),
        cardInput.luhnValid(value),
        cardInput.nameError(value),
        cardInput.cardNumberError(value, cards),
        cardInput.expiryError(value, now),
        cardInput.cvcError(value),
      ]);
    }
  });
});

describe("the script's text", () => {
  it("cannot close its own <script> element, whatever a text contains", () => {
    expect(inlineJson({ text: "</script><b> \u2028" })).toBe(
      '{"text":"\\u003c/script>\\u003cb> \\u2028"}',
    );
    const hostile = buildCardPageScript({
      ...config,
      processing: "</script><script>alert(1)</script>",
    });
    expect(hostile).not.toMatch(/<\/script/i);
    expect(SCRIPT).not.toMatch(/<\/script/i);
  });

  it("is the same for the same input, and sends or keeps nothing", () => {
    expect(buildCardPageScript(config)).toBe(SCRIPT);
    expect(SCRIPT).not.toMatch(
      /fetch|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB|cookie|console|eval\(|innerHTML/,
    );
  });

  it("does nothing on a page without the card form", () => {
    expect(() => new FakePage(false).run()).not.toThrow();
  });
});

describe("the card form with the script", () => {
  it("groups the card number in fours and says which test card it is", () => {
    const page = new FakePage().run();
    const card = page.get(PAGE_IDS.card);
    const type = page.get(PAGE_IDS.cardType);

    card.type("42424");
    expect([card.value, card.selectionStart]).toEqual(["4242 4", 6]);
    expect(type.textContent).toBe("");
    card.type("4242 4242 4242 4242");
    expect(type.textContent).toBe("Test kartica — uspijeva");
    card.type("4000-0000-0000-0002");
    expect(card.value).toBe("4000 0000 0000 0002");
    expect(type.textContent).toBe("Test kartica — odbija se");
    // Nothing is shown as an error while the buyer is still typing for the first time.
    card.type("4000");
    expect(page.errors()).toEqual([null, null, null, null]);
  });

  it("adds the slash to the expiry, lets it be deleted, and keeps the CVC to three digits", () => {
    const page = new FakePage().run();
    const expiry = page.get(PAGE_IDS.expiry);
    expiry.type("12");
    expect(expiry.value).toBe("12/");
    expiry.type("12", "deleteContentBackward");
    expect(expiry.value).toBe("12");
    expiry.type("1229");
    expect(expiry.value).toBe("12/29");

    const cvc = page.get(PAGE_IDS.cvc);
    cvc.type("12a34");
    expect(cvc.value).toBe("123");
  });

  it("an empty form is not sent: every field says why, and the focus goes to the first one", () => {
    const page = new FakePage().run();
    const sent = page.get(PAGE_IDS.form).fire("submit");

    expect(sent.prevented).toBe(true);
    expect(page.errors()).toEqual([
      "name:required",
      "card:required",
      "exp:required",
      "cvc:required",
    ]);
    expect(page.focused).toBe(PAGE_IDS.name);
    expect(page.get(PAGE_IDS.card).getAttribute("aria-invalid")).toBe("true");
    expect(page.get(PAGE_IDS.card).getAttribute("aria-describedby")).toBe(
      "card-error card-hint",
    );
    expect(page.get(PAGE_IDS.expiry).getAttribute("aria-describedby")).toBe(
      "exp-error",
    );
    expect(page.get(PAGE_IDS.submit).disabled).toBe(false);
  });

  it.each([
    ["4242 4242 4242 424", "card:incomplete"],
    ["4242 4242 4242 4241", "card:invalid"],
    // A real-looking number that passes Luhn: refused in the browser, never sent.
    ["5555 5555 5555 4444", "card:not_test_card"],
  ])("card %j is not sent: %s, focus on the card field", (card, error) => {
    const page = new FakePage().run();
    page.fillIn(card);
    const sent = page.get(PAGE_IDS.form).fire("submit");

    expect(sent.prevented).toBe(true);
    expect(page.errors()).toEqual([null, error, null, null]);
    expect(page.focused).toBe(PAGE_IDS.card);
  });

  it("an error goes away as soon as the field is right, and comes when a field is left wrong", () => {
    const page = new FakePage().run();
    page.get(PAGE_IDS.form).fire("submit");
    page.fillIn();
    expect(page.errors()).toEqual([null, null, null, null]);
    for (const id of [PAGE_IDS.name, PAGE_IDS.card, PAGE_IDS.cvc])
      expect(page.get(id).getAttribute("aria-invalid")).toBeNull();
    expect(
      page.get(PAGE_IDS.expiry).getAttribute("aria-describedby"),
    ).toBeNull();
    expect(page.get(PAGE_IDS.cvc).getAttribute("aria-describedby")).toBe(
      "cvc-hint",
    );

    const fresh = new FakePage().run();
    const expiry = fresh.get(PAGE_IDS.expiry);
    // Left empty: nothing yet. Left with a past date: said at once.
    expiry.fire("blur");
    expect(fresh.errors()).toEqual([null, null, null, null]);
    expiry.type("0120");
    expiry.fire("blur");
    expect(fresh.errors()).toEqual([null, null, "exp:expired", null]);
    expiry.type("1399");
    expect(fresh.errors()).toEqual([null, null, "exp:month", null]);
  });

  it("a complete form is sent ONCE: the button is disabled and says so; a second submit is stopped", () => {
    const page = new FakePage().run();
    const form = page.get(PAGE_IDS.form);
    const button = page.get(PAGE_IDS.submit);
    page.fillIn();

    expect(form.fire("submit").prevented).toBe(false);
    expect([button.disabled, button.textContent]).toEqual([
      true,
      "Obrađujemo plaćanje…",
    ]);
    expect(page.get(PAGE_IDS.status).textContent).toBe("Obrađujemo plaćanje…");
    expect(form.getAttribute("aria-busy")).toBe("true");
    // Read-only, not disabled: the card number must still be in the request.
    expect(page.get(PAGE_IDS.card).readOnly).toBe(true);
    expect(page.get(PAGE_IDS.card).disabled).toBe(false);
    expect(form.fire("submit").prevented).toBe(true);
    // A fill button does nothing now either.
    page.fills[1]!.fire("click");
    expect(page.get(PAGE_IDS.card).value).toBe("4242 4242 4242 4242");

    // Back with the browser's back button (page cache): usable again.
    page.window.fire("pageshow", event({ persisted: true }));
    expect([button.disabled, button.textContent]).toEqual([
      false,
      "Platite 12,00 €",
    ]);
    expect(form.fire("submit").prevented).toBe(false);
  });

  it("„Popunite“ appears with the script, fills the number and the empty fields, and keeps what was typed", () => {
    const page = new FakePage().run();
    expect(page.fills.map((fill) => fill.hidden)).toEqual([false, false]);

    page.get(PAGE_IDS.name).type("Ana Kovač");
    page.fills[1]!.fire("click");
    expect(page.get(PAGE_IDS.card).value).toBe("4000 0000 0000 0002");
    expect(page.get(PAGE_IDS.cardType).textContent).toBe(
      "Test kartica — odbija se",
    );
    expect(page.get(PAGE_IDS.name).value).toBe("Ana Kovač");
    expect(page.get(PAGE_IDS.expiry).value).toMatch(/^12\/\d{2}$/);
    expect(page.get(PAGE_IDS.cvc).value).toBe("123");
    expect(page.focused).toBe(PAGE_IDS.submit);
    expect(page.get(PAGE_IDS.form).fire("submit").prevented).toBe(false);
  });
});
