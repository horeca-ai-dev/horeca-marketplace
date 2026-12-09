/**
 * The mock card gateway's HOSTED CARD PAGE (D10-A3, decision 012 §6; route table in `gateway.ts`; redesigned in
 * D17-A3):
 *
 *   GET  /gateway/pay/{id}   the card form — or the 3-D Secure challenge, "processing", "already completed", or 404
 *   POST /gateway/pay/{id}   the card form's submit → `payWithCard` → 303 to our platform's return page
 *                            (the 3-D Secure card: 303 back to this page, which then shows the challenge);
 *                            the challenge's submit (`challenge=approve|fail`) → `completeChallenge` → 303 (D15-A2)
 *
 * Both forms post to the SAME path: our Nginx publishes exactly `/gateway/pay/{id}` and nothing below it.
 *
 * No key: this is the buyer's browser, and the unguessable payment id is the only secret. Server-rendered HTML with
 * one inline stylesheet and — on the card form only — one inline script (`gateway-page-script.ts`: formatting,
 * inline errors, the sending state). No external asset. THE PAGE WORKS WITHOUT THE SCRIPT: the form is a plain POST.
 *
 * The page belongs to a FICTIONAL payment provider, "Komovi Pay" — its own name and colours (indigo on grey-blue),
 * on purpose nothing of our marketplace's green and nothing that looks like a real bank or card company: no brand
 * names, no logos. The texts are the gateway's own (it plays an EXTERNAL system, so they are not in our message
 * catalogues) — Montenegrin, like everything a user sees.
 *
 * It calls ONLY `getPayment`, `payWithCard` and `completeChallenge` and has no state of its own: what it shows is
 * what those answer (which page a `requires_card` payment gets is its `step`).
 * The gateway knows no "expired" and no "cancelled" payment — expiry is our platform's (D15-B0), and „Nazad na
 * prodavnicu" is a plain link to the return URL that changes nothing: the payment stays open and „Platite" in our
 * app leads back to it.
 *
 * CARD DATA IS NEVER LOGGED OR STORED (CLAUDE.md "Security"). What guarantees it here:
 *   - ONLY THE CARD NUMBER IS SENT: the name, expiry and CVC inputs have no `name` attribute, so a browser does not
 *     put them into the request at all — they are checked in the browser (when the script runs) and go nowhere;
 *   - the form is `method="post"`: the number is only ever in the request BODY, and http.ts logs the method, the
 *     path, the status and the duration — never a query string or a body;
 *   - this file has no logger and never puts input into an Error, so http.ts's `log.error({ err })` cannot carry it;
 *   - the number lives in one local variable that goes to `payWithCard` and nowhere else — it is never written back
 *     into the page (after an error the field is empty), and the server reads no other field of the card form;
 *   - `autocomplete="off"` on the number and the CVC: the browser should not offer a saved REAL card on a test page
 *     (name and expiry carry `cc-name` / `cc-exp`); and the script refuses a number that is not a documented test
 *     card before the form is sent.
 * `gateway-page.test.ts` runs the real server with a capturing logger and checks the log.
 */
import { createHash } from "node:crypto";
import { formatMoney } from "@/lib/format";
import type { GatewayRequest, GatewayRouteDeps } from "./gateway";
import { escapeHtml } from "./gateway-api";
import {
  buildCardPageScript,
  FILL_ATTRIBUTE,
  PAGE_IDS,
} from "./gateway-page-script";
import {
  CHALLENGE_DECISIONS,
  TEST_CARDS,
  type ChallengeDecision,
  type GatewayFailureCode,
  type GatewayPayment,
} from "./gateway-types";
import { html, type ApiResponse } from "./response";

/** The card form's one SUBMITTED field (name, expiry and CVC have no `name` and never leave the browser). */
export const CARD_FIELD = "cardNumber";
/** The 3-D Secure challenge's field: its two buttons carry `approve` / `fail`. */
export const CHALLENGE_FIELD = "challenge";
/** The "processing" page reloads itself this often (no script) until the timeout card's result is there. */
export const PROCESSING_REFRESH_SECONDS = 3;
/** The fictional provider this page belongs to. */
export const PROVIDER_NAME = "Komovi Pay";
/**
 * Who is paid. The gateway has ONE merchant account (one API key, PAYMENT_GATEWAY_API_KEY), so its name is a
 * constant here — a payment carries none, and adding one would change the API our platform calls.
 */
export const MERCHANT_NAME = "HoReCa Marketplace";

const TEXT = {
  banner: "TEST — ne unosite pravu karticu",
  environment: "Testno okruženje",
  footer: `${PROVIDER_NAME} je izmišljeni pružalac plaćanja za potrebe testiranja. Novac se ne naplaćuje.`,
  payTitle: "Plaćanje karticom",
  errorPrefix: "Greška: ",
  summaryLabel: "Pregled plaćanja",
  merchant: "Trgovac",
  order: "Porudžbina",
  amount: "Iznos",
  backToShop: "Nazad na prodavnicu",
  nameLabel: "Ime i prezime na kartici",
  cardLabel: "Broj kartice",
  cardHint: "Prihvataju se samo test kartice navedene ispod.",
  expiryLabel: "Važi do (MM/GG)",
  expiryPlaceholder: "MM/GG",
  cvcLabel: "CVC",
  cvcHint: "3 cifre na poleđini kartice",
  submit: (amount: string) => `Platite ${amount}`,
  processing: "Obrađujemo plaćanje…",
  noCharge: "Ovo je testno okruženje: novac se ne naplaćuje.",
  testCards: "Test kartice",
  testCardType: (what: string) => `Test kartica — ${what}`,
  fill: "Popunite",
  fillLabel: (card: string) => `Popunite karticu ${card}`,
  fillName: "Test Kupac",
  fillCvc: "123",
  testCardSuccess: "plaćanje uspijeva",
  testCardDeclined: "kartica se odbija",
  testCardThreeDSecure: "traži potvrdu banke (3-D Secure)",
  testCardInsufficientFunds: "nema dovoljno sredstava",
  testCardProcessingError: "greška u obradi",
  testCardTimeout: "banka ne odgovara na vrijeme",
  challengeKicker: "Provjera identiteta",
  challengeTitle: "Potvrda banke (3-D Secure)",
  challengeText:
    "Banka traži da potvrdite ovo plaćanje. Ovo je testno okruženje: izaberite ishod potvrde.",
  challengeApprove: "Potvrdite plaćanje",
  challengeFail: "Odbijte potvrdu",
  processingTitle: "Obrada plaćanja je u toku",
  processingText:
    "Banka još nije odgovorila. Stranica se sama osvježava; možete se i vratiti u prodavnicu — ishod će biti zabilježen.",
  errorEmpty: "Unesite broj kartice.",
  errorUnknownCard:
    "Ovaj broj nije test kartica. Unesite jednu od test kartica navedenih ispod.",
  errorCardIncomplete: "Broj kartice nije potpun.",
  errorCardInvalid: "Broj kartice nije ispravan. Provjerite cifre.",
  errorNameRequired: "Unesite ime i prezime sa kartice.",
  errorNameShort: "Unesite puno ime i prezime sa kartice.",
  errorExpiryRequired: "Unesite datum do kojeg kartica važi.",
  errorExpiryFormat: "Unesite datum u obliku MM/GG.",
  errorExpiryMonth: "Mjesec mora biti između 01 i 12.",
  errorExpiryExpired: "Kartica je istekla.",
  errorCvcRequired: "Unesite CVC.",
  errorCvcLength: "CVC ima 3 cifre.",
  completedTitle: "Plaćanje je već završeno",
  completedSucceeded:
    "Kartica je prihvaćena. Ovo plaćanje se ne može ponoviti.",
  completedDeclined: "Kartica je odbijena. Ovo plaćanje se ne može ponoviti.",
  completedInsufficientFunds:
    "Na kartici nema dovoljno sredstava. Ovo plaćanje se ne može ponoviti.",
  completedAuthenticationFailed:
    "Potvrda banke (3-D Secure) nije uspjela. Ovo plaćanje se ne može ponoviti.",
  completedProcessingError:
    "Došlo je do greške u obradi plaćanja. Ovo plaćanje se ne može ponoviti.",
  completedTimeout:
    "Banka nije odgovorila na vrijeme. Ovo plaćanje se ne može ponoviti.",
  back: "Vratite se u prodavnicu",
  notFoundTitle: "Plaćanje nije pronađeno",
  notFound:
    "Link za plaćanje nije ispravan ili više ne važi. Vratite se u prodavnicu i pokušajte ponovo.",
  badRequestTitle: "Zahtjev nije ispravan",
  badRequest:
    "Obrazac nije poslat u očekivanom obliku. Otvorite stranicu za plaćanje ponovo.",
} as const;

/**
 * The provider's own look — not our tokens (src/app/globals.css): indigo `--accent` on a grey-blue page. Only the
 * banner keeps our "negative" tone (DESIGN.md → GatewayTestBanner). Phone first: one column up to 52rem, then the
 * summary on the left and the form on the right. Contrast (WCAG): white on `--accent` 7.9, on `--accent-hover`
 * 9.9, on the disabled button 7.6; `--muted` on `--page` 6.9; `--error` on white 6.6; the banner 6.4; control
 * borders and placeholders (`--control`) 4.8.
 * No `url()`: the policy below loads nothing.
 */
const CSS = `
:root{--accent:#4338ca;--accent-hover:#3730a3;--ink:#14182b;--muted:#4b5563;--page:#f3f4f8;--panel:#fff;--line:#d9dce6;--control:#6b7280;--error:#b42318;--banner-bg:#fbe5e2;--banner-text:#9e241c}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{-webkit-text-size-adjust:100%;scroll-padding-top:4rem}
body{margin:0;background:var(--page);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
.banner{position:sticky;top:0;z-index:1;margin:0;padding:.5rem 1rem;background:var(--banner-bg);color:var(--banner-text);border-bottom:2px solid var(--banner-text);font-size:.9375rem;font-weight:700;text-align:center}
.shell{max-width:28rem;margin:0 auto;padding:1.25rem 1rem 2.5rem}
.brand{display:flex;align-items:center;gap:.625rem;margin:0 0 1.25rem;font-weight:700;letter-spacing:-.01em}
.mark{flex:none;width:.875rem;height:.875rem;margin:0 .125rem;border-radius:3px;background:var(--accent);transform:rotate(45deg)}
.brand small{margin-left:auto;color:var(--muted);font-size:.8125rem;font-weight:500;letter-spacing:0}
.back{display:inline-block;margin:0 0 .75rem;padding:.625rem 0;color:var(--ink);font-size:.9375rem;font-weight:500;text-underline-offset:3px}
dl{margin:0 0 1.25rem}
dt{color:var(--muted);font-size:.8125rem}
dd{margin:0 0 .5rem;font-weight:500;overflow-wrap:anywhere}
dd.amount{margin:0;font-size:2rem;line-height:1.2;font-weight:700;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:1.25rem;box-shadow:0 1px 2px rgba(20,24,43,.06),0 8px 24px rgba(20,24,43,.06)}
.kicker{margin:0 0 .25rem;color:var(--muted);font-size:.75rem;font-weight:600;letter-spacing:.06em;text-transform:uppercase}
h1{margin:0 0 1rem;font-size:1.125rem;line-height:1.3}
p{margin:0 0 1rem}
.panel>p:last-child{margin-bottom:0}
a{color:var(--accent-hover);font-weight:600;text-underline-offset:3px}
.field{margin:0 0 1rem}
.row{display:grid;grid-template-columns:1fr 1fr;gap:.75rem;align-items:start}
label{display:block;margin:0 0 .25rem;font-size:.875rem;font-weight:600}
input{display:block;width:100%;height:3rem;padding:0 .75rem;border:1px solid var(--control);border-radius:8px;background:var(--panel);color:inherit;font:inherit;font-variant-numeric:tabular-nums}
input::placeholder{color:var(--control);opacity:1}
input[readonly]{background:var(--page)}
input[aria-invalid="true"]{border-color:var(--error);box-shadow:0 0 0 1px var(--error)}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.hint{margin:.375rem 0 0;color:var(--muted);font-size:.8125rem}
.type{margin:.375rem 0 0;color:var(--accent-hover);font-size:.8125rem;font-weight:600}
.type:empty{display:none}
.error{margin:.375rem 0 0;color:var(--error);font-size:.875rem;font-weight:600}
button{font:inherit;cursor:pointer}
button[type=submit]{display:block;width:100%;min-height:3rem;margin:1.25rem 0 0;padding:.5rem 1rem;border:0;border-radius:8px;background:var(--accent);color:#fff;font-size:1rem;font-weight:600;transition:background-color .15s}
button[type=submit]:hover{background:var(--accent-hover)}
button[type=submit]:disabled{background:var(--muted);cursor:progress}
button.secondary{margin-top:.75rem;border:1px solid var(--control);background:var(--panel);color:var(--ink)}
button.secondary:hover{background:var(--page)}
.note{margin:.75rem 0 0;color:var(--muted);font-size:.8125rem;text-align:center}
details{margin:1rem 0 0;border:1px solid var(--line);border-radius:12px;background:var(--panel)}
summary{padding:.875rem 1.25rem;border-radius:12px;font-size:.9375rem;font-weight:600;cursor:pointer}
details ul{margin:0;padding:0 1.25rem .5rem;list-style:none}
details li{display:flex;align-items:center;gap:.75rem;min-height:3.5rem;padding:.5rem 0;border-top:1px solid var(--line);color:var(--muted);font-size:.875rem}
details li>span{flex:1;min-width:0}
code{display:block;color:var(--ink);font:inherit;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.fill{flex:none;min-height:2.75rem;padding:0 .875rem;border:1px solid var(--control);border-radius:8px;background:var(--panel);color:var(--ink);font-size:.875rem;font-weight:600}
.fill:hover{background:var(--page)}
.foot{margin:1.5rem 0 0;color:var(--muted);font-size:.75rem;text-align:center}
.sr{position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.spinner{width:2.5rem;height:2.5rem;margin:0 0 1rem;border:4px solid var(--line);border-top-color:var(--accent);border-radius:50%;animation:spin .9s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.spinner{animation:none}button[type=submit]{transition:none}}
@media (min-width:52rem){.shell{padding-top:2.5rem}.wide{max-width:55rem}.split{display:grid;grid-template-columns:minmax(0,1fr) 26rem;gap:3rem;align-items:start}.summary{position:sticky;top:4.5rem;padding-top:.25rem}dd.amount{font-size:2.5rem}.panel{padding:1.5rem}}
`;

/** The listed test cards, in the order of the outcome table (gateway-types.ts). */
const TEST_CARD_LIST: readonly (readonly [string, string])[] = [
  [TEST_CARDS.success, TEXT.testCardSuccess],
  [TEST_CARDS.declined, TEXT.testCardDeclined],
  [TEST_CARDS.threeDSecure, TEXT.testCardThreeDSecure],
  [TEST_CARDS.insufficientFunds, TEXT.testCardInsufficientFunds],
  [TEST_CARDS.processingError, TEXT.testCardProcessingError],
  [TEST_CARDS.timeout, TEXT.testCardTimeout],
];

/** The card form's script: the same text for every payment, so one hash allows it. */
const SCRIPT = buildCardPageScript({
  testCards: Object.fromEntries(
    TEST_CARD_LIST.map(([card, what]) => [card, TEXT.testCardType(what)]),
  ),
  errors: {
    name: { required: TEXT.errorNameRequired, too_short: TEXT.errorNameShort },
    card: {
      required: TEXT.errorEmpty,
      incomplete: TEXT.errorCardIncomplete,
      invalid: TEXT.errorCardInvalid,
      not_test_card: TEXT.errorUnknownCard,
    },
    expiry: {
      required: TEXT.errorExpiryRequired,
      format: TEXT.errorExpiryFormat,
      month: TEXT.errorExpiryMonth,
      expired: TEXT.errorExpiryExpired,
    },
    cvc: { required: TEXT.errorCvcRequired, length: TEXT.errorCvcLength },
  },
  processing: TEXT.processing,
  fill: { name: TEXT.fillName, cvc: TEXT.fillCvc },
});

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("base64");

/**
 * Stricter than `html()`'s default: the one stylesheet is allowed by its hash instead of `'unsafe-inline'`, and
 * nothing else loads. `withScript` (the card form only) adds the hash of the one inline script — every other page
 * allows no script at all. No `form-action`, for the reason given in response.ts.
 */
const headers = (withScript: boolean): Record<string, string> => ({
  "Content-Security-Policy": `default-src 'none'; style-src 'sha256-${sha256(CSS)}'; ${
    withScript ? `script-src 'sha256-${sha256(SCRIPT)}'; ` : ""
  }frame-ancestors 'none'; base-uri 'none'`,
  "X-Content-Type-Options": "nosniff",
});
const PAGE_HEADERS = headers(false);
const FORM_HEADERS = headers(true);

/** `4242424242424242` → `4242 4242 4242 4242`, as people read a card. */
const grouped = (card: string) => card.replace(/(.{4})(?=.)/g, "$1 ");

type LayoutOptions = {
  /** The card form: two columns on a wide screen, and the script. */
  form?: boolean;
  refreshSeconds?: number;
};

/** Every page: the fixed banner first, then the provider's line and the content. `body` is already escaped HTML. */
function layout(title: string, body: string, options: LayoutOptions): string {
  const { form = false, refreshSeconds } = options;
  return `<!doctype html>
<html lang="sr-Latn-ME"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">${refreshSeconds ? `\n<meta http-equiv="refresh" content="${refreshSeconds}">` : ""}
<title>${escapeHtml(title)}</title>
<style>${CSS}</style></head>
<body><p class="banner" role="note">${escapeHtml(TEXT.banner)}</p>
<div class="shell${form ? " wide" : ""}"><header class="brand"><span class="mark" aria-hidden="true"></span>${escapeHtml(PROVIDER_NAME)}<small>${escapeHtml(TEXT.environment)}</small></header>
<main>${body}</main>
<p class="foot">${escapeHtml(TEXT.footer)}</p></div>${form ? `\n<script>${SCRIPT}</script>` : ""}
</body></html>`;
}

const page = (
  status: number,
  title: string,
  body: string,
  options: LayoutOptions = {},
) =>
  html(
    status,
    layout(title, body, options),
    options.form ? FORM_HEADERS : PAGE_HEADERS,
  );

/** Who is paid, for what and how much, as every page of an open payment shows them. `amount` is formatted. */
const summary = (payment: GatewayPayment, amount: string) =>
  `<dl><dt>${escapeHtml(TEXT.merchant)}</dt><dd>${escapeHtml(MERCHANT_NAME)}</dd>
<dt>${escapeHtml(TEXT.order)}</dt><dd>${escapeHtml(payment.description)}</dd>
<dt>${escapeHtml(TEXT.amount)}</dt><dd class="amount">${escapeHtml(amount)}</dd></dl>`;

/**
 * „Nazad na prodavnicu": the payment's own return URL, with nothing appended — our return page reads a return
 * without `status` as "the buyer left the card page" (unpaid). Nothing changes at the gateway.
 */
const backToShop = (payment: GatewayPayment) =>
  `<a class="back" href="${escapeHtml(payment.returnUrl)}"><span aria-hidden="true">← </span>${escapeHtml(TEXT.backToShop)}</a>`;

/** What the "already completed" page says for a declined payment. */
const DECLINED_TEXT: Record<GatewayFailureCode, string> = {
  card_declined: TEXT.completedDeclined,
  insufficient_funds: TEXT.completedInsufficientFunds,
  authentication_failed: TEXT.completedAuthenticationFailed,
  processing_error: TEXT.completedProcessingError,
  timeout: TEXT.completedTimeout,
};

const messagePage = (status: number, title: string, text: string) =>
  page(
    status,
    title,
    `<div class="panel"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></div>`,
  );

const notFound = () => messagePage(404, TEXT.notFoundTitle, TEXT.notFound);

/** An empty error box per field: the script fills it; `role="alert"` makes a screen reader say it. */
const errorBox = (id: string, text?: string) =>
  `<p id="${id}-error" class="error" role="alert"${text ? "" : " hidden"}>${text ? escapeHtml(text) : ""}</p>`;

/**
 * The card form. `error` is one of our own texts about the card number; the number the buyer typed is never put
 * back. Only the card number has a `name`: nothing else of the form is sent.
 */
function formPage(
  status: number,
  payment: GatewayPayment,
  error?: string,
): ApiResponse {
  const amount = formatMoney(BigInt(payment.amountCents));
  const { name, card, expiry, cvc } = PAGE_IDS;
  const described = error ? `${card}-error ${card}-hint` : `${card}-hint`;
  const body = `<div class="split">
<section class="summary" aria-label="${escapeHtml(TEXT.summaryLabel)}">
${backToShop(payment)}
${summary(payment, amount)}
</section>
<div>
<section class="panel"><h1>${escapeHtml(TEXT.payTitle)}</h1>
<form method="post" action="/gateway/pay/${escapeHtml(payment.id)}" id="${PAGE_IDS.form}" novalidate>
<div class="field"><label for="${name}">${escapeHtml(TEXT.nameLabel)}</label>
<input id="${name}" type="text" autocomplete="cc-name" autocapitalize="words" spellcheck="false" maxlength="100" required>
${errorBox(name)}</div>
<div class="field"><label for="${card}">${escapeHtml(TEXT.cardLabel)}</label>
<input id="${card}" name="${CARD_FIELD}" type="text" inputmode="numeric" autocomplete="off" maxlength="32" placeholder="1234 1234 1234 1234" required${error ? " autofocus" : ""} aria-describedby="${described}"${error ? ' aria-invalid="true"' : ""}>
${errorBox(card, error)}
<p id="${PAGE_IDS.cardType}" class="type" aria-live="polite"></p>
<p id="${card}-hint" class="hint">${escapeHtml(TEXT.cardHint)}</p></div>
<div class="row">
<div class="field"><label for="${expiry}">${escapeHtml(TEXT.expiryLabel)}</label>
<input id="${expiry}" type="text" inputmode="numeric" autocomplete="cc-exp" maxlength="7" placeholder="${escapeHtml(TEXT.expiryPlaceholder)}" required>
${errorBox(expiry)}</div>
<div class="field"><label for="${cvc}">${escapeHtml(TEXT.cvcLabel)}</label>
<input id="${cvc}" type="text" inputmode="numeric" autocomplete="off" maxlength="3" required aria-describedby="${cvc}-hint">
${errorBox(cvc)}
<p id="${cvc}-hint" class="hint">${escapeHtml(TEXT.cvcHint)}</p></div>
</div>
<button type="submit" id="${PAGE_IDS.submit}">${escapeHtml(TEXT.submit(amount))}</button>
<p id="${PAGE_IDS.status}" class="sr" role="status"></p>
<p class="note">${escapeHtml(TEXT.noCharge)}</p>
</form></section>
<details${error ? " open" : ""}><summary>${escapeHtml(TEXT.testCards)}</summary><ul>
${TEST_CARD_LIST.map(([number, what]) => `<li><span><code>${grouped(number)}</code>${escapeHtml(what)}</span><button type="button" class="fill" ${FILL_ATTRIBUTE}="${number}" aria-label="${escapeHtml(TEXT.fillLabel(grouped(number)))}" hidden>${escapeHtml(TEXT.fill)}</button></li>`).join("\n")}
</ul></details>
</div>
</div>`;
  return page(
    status,
    error ? TEXT.errorPrefix + TEXT.payTitle : TEXT.payTitle,
    body,
    { form: true },
  );
}

/** The 3-D Secure challenge (D15-A2): one form, two buttons — which one was pressed is the `challenge` field. */
function challengePage(status: number, payment: GatewayPayment): ApiResponse {
  const amount = formatMoney(BigInt(payment.amountCents));
  const [approve, fail] = CHALLENGE_DECISIONS;
  return page(
    status,
    TEXT.challengeTitle,
    `<div class="panel"><p class="kicker">${escapeHtml(TEXT.challengeKicker)}</p><h1>${escapeHtml(TEXT.challengeTitle)}</h1>
${summary(payment, amount)}
<p>${escapeHtml(TEXT.challengeText)}</p>
<form method="post" action="/gateway/pay/${escapeHtml(payment.id)}">
<button type="submit" name="${CHALLENGE_FIELD}" value="${approve}">${escapeHtml(TEXT.challengeApprove)}</button>
<button type="submit" name="${CHALLENGE_FIELD}" value="${fail}" class="secondary">${escapeHtml(TEXT.challengeFail)}</button>
</form></div>`,
  );
}

/**
 * The timeout card's wait (D15-A2): no result yet. The page reloads itself until the payment is final and then
 * shows "already completed"; the link back says `status=processing`, like the redirect did.
 */
function processingPage(deps: GatewayRouteDeps, payment: GatewayPayment) {
  // As in `completedPage`: with the wait open, `payWithCard` answers the same redirect again and changes nothing.
  const again = deps.gateway.payWithCard(payment.id, "");
  const link =
    again.outcome === "processing" || again.outcome === "completed"
      ? `<p><a href="${escapeHtml(again.redirectUrl)}">${escapeHtml(TEXT.back)}</a></p>`
      : "";
  return page(
    200,
    TEXT.processingTitle,
    `<div class="panel"><div class="spinner" aria-hidden="true"></div><h1>${escapeHtml(TEXT.processingTitle)}</h1><p>${escapeHtml(TEXT.processingText)}</p>${link}</div>`,
    { refreshSeconds: PROCESSING_REFRESH_SECONDS },
  );
}

/** The page of a payment that is still open, by its step. */
function openPage(deps: GatewayRouteDeps, payment: GatewayPayment) {
  if (payment.step === "three_d_secure") return challengePage(200, payment);
  if (payment.step === "processing") return processingPage(deps, payment);
  return formPage(200, payment);
}

const isChallengeDecision = (value: string): value is ChallengeDecision =>
  (CHALLENGE_DECISIONS as readonly string[]).includes(value);

/** A payment that was completed before: what happened, and the way back to our platform. */
function completedPage(deps: GatewayRouteDeps, payment: GatewayPayment) {
  // The link back needs the return URL with `?payment=&status=`, which only `payWithCard` builds. Calling it with
  // an empty number is safe under the contract (gateway-types.ts): for a payment that is already completed it
  // answers "the same answer again" before it looks at the number — nothing changes and no second event is sent.
  // And should the payment not be completed after all, an empty number is `invalid_card`: nothing changes either.
  const again = deps.gateway.payWithCard(payment.id, "");
  const text =
    payment.status === "succeeded"
      ? TEXT.completedSucceeded
      : DECLINED_TEXT[payment.failureCode ?? "card_declined"];
  const link =
    again.outcome === "completed"
      ? `<p><a href="${escapeHtml(again.redirectUrl)}">${escapeHtml(TEXT.back)}</a></p>`
      : "";
  return page(
    200,
    TEXT.completedTitle,
    `<div class="panel"><h1>${escapeHtml(TEXT.completedTitle)}</h1><p>${escapeHtml(text)}</p>${link}</div>`,
  );
}

export async function payPage(
  deps: GatewayRouteDeps,
  request: GatewayRequest,
  id: string,
): Promise<ApiResponse> {
  if (request.method === "GET") {
    const payment = deps.gateway.getPayment(id);
    if (!payment) return notFound();
    return payment.status === "requires_card"
      ? openPage(deps, payment)
      : completedPage(deps, payment);
  }

  const contentType = request.headers["content-type"] ?? "";
  if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(contentType))
    return messagePage(415, TEXT.badRequestTitle, TEXT.badRequest);

  const form = new URLSearchParams(await request.readBody());
  const here = `/gateway/pay/${id}`;

  // The 3-D Secure challenge's submit (D15-A2): the field is only on that form.
  const decision = form.get(CHALLENGE_FIELD);
  if (decision !== null) {
    if (!isChallengeDecision(decision))
      return messagePage(400, TEXT.badRequestTitle, TEXT.badRequest);
    const chosen = deps.gateway.completeChallenge(id, decision);
    if (chosen.outcome === "not_found") return notFound();
    // Completed now or before: the same redirect. No challenge open: back to whatever this payment's page is now.
    return html(303, "", {
      ...PAGE_HEADERS,
      Location: chosen.outcome === "completed" ? chosen.redirectUrl : here,
    });
  }

  // The only place the card number exists: this variable → payWithCard. Never logged, stored or echoed.
  const cardNumber = form.get(CARD_FIELD) ?? "";
  const result = deps.gateway.payWithCard(id, cardNumber);

  if (result.outcome === "not_found") return notFound();
  if (result.outcome === "completed" || result.outcome === "processing")
    // Now, or already before (a double submit, the back button): the same redirect, nothing happens twice.
    return html(303, "", { ...PAGE_HEADERS, Location: result.redirectUrl });
  if (result.outcome === "challenge")
    // Post/redirect/get: this page now shows the challenge, and a reload does not send the card form again.
    return html(303, "", { ...PAGE_HEADERS, Location: here });

  const payment = deps.gateway.getPayment(id);
  if (!payment) return notFound();
  return formPage(
    422,
    payment,
    cardNumber.trim() === "" ? TEXT.errorEmpty : TEXT.errorUnknownCard,
  );
}
