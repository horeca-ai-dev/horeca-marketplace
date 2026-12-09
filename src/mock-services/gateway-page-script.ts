/**
 * The hosted card page's ONE inline script (D17-A3): grouping the card number in fours, the automatic slash in the
 * expiry, the "Test kartica" line, inline errors with focus on the first one, the „Popunite" buttons of the test-card
 * panel, and the "Obrađujemo plaćanje…" state that also stops a second submit.
 *
 * The page WORKS WITHOUT IT: the form is a plain POST and the server decides on the card number as it always did.
 * The script only adds comfort and the checks of the fields the server never receives (name, expiry, CVC).
 *
 * Built from two parts:
 *   - the source of `createCardInput` (gateway-card-input.ts), pasted with `Function.prototype.toString()` — the
 *     unit-tested helpers themselves, not a copy;
 *   - the wiring below: plain browser JavaScript in a string (it is never run by Node, so TypeScript cannot check
 *     it — `gateway-page-script.test.ts` runs it against a small fake page).
 *
 * The result is the same string for every payment (nothing of a payment is in it), so `gateway-page.ts` allows it
 * by ONE hash in the Content-Security-Policy — no `'unsafe-inline'`.
 *
 * Card data: the script reads the fields to format and check them and writes nothing anywhere — no storage, no
 * request, no console.
 */
import {
  createCardInput,
  type CardNumberError,
  type CvcError,
  type ExpiryError,
  type NameError,
} from "./gateway-card-input";

/** The ids the script looks up; `gateway-page.ts` renders them. Each field's error box is `<id>-error`, its hint `<id>-hint`. */
export const PAGE_IDS = {
  form: "pay-form",
  name: "name",
  card: "card",
  expiry: "exp",
  cvc: "cvc",
  cardType: "card-type",
  submit: "pay-submit",
  status: "pay-status",
} as const;

/** The attribute of a „Popunite" button: the test number it fills in (digits only). */
export const FILL_ATTRIBUTE = "data-fill";

export type CardPageScriptConfig = {
  /** Test number (digits only) → the line shown under the card field once it is typed in full. */
  testCards: Readonly<Record<string, string>>;
  errors: {
    name: Record<NameError, string>;
    card: Record<CardNumberError, string>;
    expiry: Record<ExpiryError, string>;
    cvc: Record<CvcError, string>;
  };
  /** The submit button's text while the form is being sent. */
  processing: string;
  /** What „Popunite" puts into the other fields when they are still empty (the expiry is computed: December, in three years). */
  fill: { name: string; cvc: string };
};

/** JSON that is safe inside `<script>`: no `<` (so no `</script>`), no line separators JavaScript trips over. */
export function inlineJson(value: unknown): string {
  const lineSeparator = String.fromCharCode(0x2028);
  const paragraphSeparator = String.fromCharCode(0x2029);
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(lineSeparator, "\\u2028")
    .replaceAll(paragraphSeparator, "\\u2029");
}

const WIRING = `
  var form = document.getElementById(IDS.form);
  if (!form) return;
  var button = document.getElementById(IDS.submit);
  var status = document.getElementById(IDS.status);
  var typeLine = document.getElementById(IDS.cardType);
  var cards = Object.keys(C.testCards);
  var buttonText = button ? button.textContent : "";
  var sending = false;

  function today() {
    var d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  }

  var fields = [
    { id: IDS.name, errors: C.errors.name, check: function (v) { return H.nameError(v); } },
    { id: IDS.card, errors: C.errors.card, check: function (v) { return H.cardNumberError(v, cards); } },
    { id: IDS.expiry, errors: C.errors.expiry, check: function (v) { return H.expiryError(v, today()); } },
    { id: IDS.cvc, errors: C.errors.cvc, check: function (v) { return H.cvcError(v); } }
  ];
  var byId = {};
  for (var i = 0; i < fields.length; i++) {
    fields[i].input = document.getElementById(fields[i].id);
    fields[i].box = document.getElementById(fields[i].id + "-error");
    fields[i].hint = document.getElementById(fields[i].id + "-hint");
    fields[i].touched = false;
    if (!fields[i].input || !fields[i].box) return;
    byId[fields[i].id] = fields[i];
  }

  /* Shows or clears one field's error; answers whether the field is fine. */
  function check(field) {
    var code = field.check(field.input.value);
    var described = field.hint ? field.hint.id : "";
    if (code) {
      field.box.textContent = field.errors[code];
      field.box.hidden = false;
      field.input.setAttribute("aria-invalid", "true");
      described = field.box.id + (described ? " " + described : "");
    } else {
      field.box.textContent = "";
      field.box.hidden = true;
      field.input.removeAttribute("aria-invalid");
    }
    if (described) field.input.setAttribute("aria-describedby", described);
    else field.input.removeAttribute("aria-describedby");
    return !code;
  }

  /* While typing: only a field that already shows an error, or was left once, is checked again. */
  function recheck(field) {
    if (field.touched || field.input.getAttribute("aria-invalid") === "true") check(field);
  }

  function showType() {
    if (!typeLine) return;
    var digits = H.digitsOf(byId[IDS.card].input.value);
    typeLine.textContent = Object.prototype.hasOwnProperty.call(C.testCards, digits) ? C.testCards[digits] : "";
  }

  function wire(field, format) {
    field.input.addEventListener("input", function (event) {
      format(field.input, event);
      recheck(field);
    });
    field.input.addEventListener("blur", function () {
      if (field.input.value === "") return;
      field.touched = true;
      check(field);
    });
  }

  wire(byId[IDS.name], function () {});
  wire(byId[IDS.card], function (input) {
    var caret = input.selectionStart;
    var before = H.digitsOf(input.value.slice(0, caret == null ? input.value.length : caret)).length;
    var shown = H.formatCardNumber(input.value);
    if (shown !== input.value) {
      input.value = shown;
      var at = H.caretAfterDigits(shown, before);
      try { input.setSelectionRange(at, at); } catch (e) {}
    }
    showType();
  });
  wire(byId[IDS.expiry], function (input, event) {
    var deleting = !!event && typeof event.inputType === "string" && event.inputType.indexOf("delete") === 0;
    var shown = H.formatExpiry(input.value, deleting);
    if (shown !== input.value) input.value = shown;
  });
  wire(byId[IDS.cvc], function (input) {
    var shown = H.formatCvc(input.value);
    if (shown !== input.value) input.value = shown;
  });

  function setSending(on) {
    sending = on;
    for (var i = 0; i < fields.length; i++) fields[i].input.readOnly = on;
    if (on) form.setAttribute("aria-busy", "true");
    else form.removeAttribute("aria-busy");
    if (button) {
      button.disabled = on;
      button.textContent = on ? C.processing : buttonText;
    }
    if (status) status.textContent = on ? C.processing : "";
  }

  form.addEventListener("submit", function (event) {
    if (sending) {
      event.preventDefault();
      return;
    }
    var first = null;
    for (var i = 0; i < fields.length; i++) {
      fields[i].touched = true;
      if (!check(fields[i]) && !first) first = fields[i].input;
    }
    if (first) {
      event.preventDefault();
      first.focus();
      return;
    }
    setSending(true);
  });

  /* Back from the browser's page cache (the back button): the form can be used again. */
  window.addEventListener("pageshow", function (event) {
    if (event.persisted) setSending(false);
  });

  var fills = document.querySelectorAll("[" + FILL + "]");
  function fillFrom(source) {
    return function () {
      if (sending) return;
      var year = String((today().year + 3) % 100);
      byId[IDS.card].input.value = H.formatCardNumber(source.getAttribute(FILL) || "");
      if (byId[IDS.name].input.value === "") byId[IDS.name].input.value = C.fill.name;
      if (byId[IDS.expiry].input.value === "") byId[IDS.expiry].input.value = "12/" + (year.length < 2 ? "0" + year : year);
      if (byId[IDS.cvc].input.value === "") byId[IDS.cvc].input.value = C.fill.cvc;
      showType();
      for (var i = 0; i < fields.length; i++) recheck(fields[i]);
      if (button) button.focus();
    };
  }
  for (var j = 0; j < fills.length; j++) {
    fills[j].hidden = false;
    fills[j].addEventListener("click", fillFrom(fills[j]));
  }

  showType();
`;

/**
 * The helpers as a browser gets them: an expression that answers the object `createCardInput()` returns.
 *
 * `__name`: when our code is run by `tsx` (`pnpm mock:dev`), esbuild's "keep names" option wraps every nested
 * function as `__name(function …, "name")` — a helper that exists in the Node module and not in the browser, where
 * the pasted source then failed with "__name is not defined" (found by rendering the page; Vitest and the
 * `build:entries` bundle do not add it). The stand-in below just hands the function back.
 */
export const CARD_INPUT_SOURCE = `(function () {
  var __name = function (fn) { return fn; };
  return (${createCardInput.toString()})();
})()`;

/** The script's text (without the `<script>` tags). The same input gives the same text, so its hash is stable. */
export function buildCardPageScript(config: CardPageScriptConfig): string {
  return `(function () {
  "use strict";
  var H = ${CARD_INPUT_SOURCE};
  var C = ${inlineJson(config)};
  var IDS = ${inlineJson(PAGE_IDS)};
  var FILL = ${inlineJson(FILL_ATTRIBUTE)};
${WIRING}})();`;
}
