/**
 * The mock card gateway's HOSTED CARD PAGE (D10-A3, decision 012 §6; route table in `gateway.ts`):
 *
 *   GET  /gateway/pay/{id}   the card form — or "already completed", or 404
 *   POST /gateway/pay/{id}   the card form's submit → `payWithCard` → 303 to our platform's return page
 *
 * No key: this is the buyer's browser, and the unguessable payment id is the only secret. Plain server-rendered
 * HTML, no JavaScript and no external asset. The texts are the gateway's own (it plays an EXTERNAL system, so they
 * are not in our message catalogues) — Montenegrin, like everything a user sees.
 *
 * It calls ONLY `getPayment` and `payWithCard` and has no state of its own: what it shows is what those two answer.
 * The gateway knows no "expired" payment — expiry is our platform's (D15-B0).
 *
 * CARD NUMBERS ARE NEVER LOGGED OR STORED (CLAUDE.md "Security"). What guarantees it here:
 *   - the form is `method="post"`: the number is only ever in the request BODY, and http.ts logs the method, the
 *     path, the status and the duration — never a query string or a body;
 *   - this file has no logger and never puts input into an Error, so http.ts's `log.error({ err })` cannot carry it;
 *   - the number lives in one local variable that goes to `payWithCard` and nowhere else — it is never written back
 *     into the page (after an error the field is empty);
 *   - `autocomplete="off"`: the browser should not offer a saved REAL card on a test page.
 * `gateway-page.test.ts` runs the real server with a capturing logger and checks the log.
 */
import { createHash } from "node:crypto";
import { formatMoney } from "@/lib/format";
import type { GatewayRequest, GatewayRouteDeps } from "./gateway";
import { escapeHtml } from "./gateway-api";
import { TEST_CARDS, type GatewayPayment } from "./gateway-types";
import { html, type ApiResponse } from "./response";

/** The form's one field. */
export const CARD_FIELD = "cardNumber";

const TEXT = {
  banner: "TEST — ne unosite pravu karticu",
  bank: "Test banka · plaćanje karticom",
  payTitle: "Plaćanje karticom",
  errorPrefix: "Greška: ",
  amount: "Iznos",
  description: "Opis",
  cardLabel: "Broj kartice",
  cardHint:
    "Ovo je testno okruženje: novac se ne naplaćuje. Prihvataju se samo test kartice navedene ispod.",
  testCards: "Test kartice",
  testCardSuccess: "plaćanje uspijeva",
  testCardDeclined: "kartica se odbija",
  submit: (amount: string) => `Platite ${amount}`,
  errorEmpty: "Unesite broj kartice.",
  errorUnknownCard:
    "Ovaj broj nije test kartica. Unesite jednu od test kartica navedenih ispod.",
  completedTitle: "Plaćanje je već završeno",
  completedSucceeded:
    "Kartica je prihvaćena. Ovo plaćanje se ne može ponoviti.",
  completedDeclined: "Kartica je odbijena. Ovo plaćanje se ne može ponoviti.",
  back: "Vratite se u prodavnicu",
  notFoundTitle: "Plaćanje nije pronađeno",
  notFound:
    "Link za plaćanje nije ispravan ili više ne važi. Vratite se u prodavnicu i pokušajte ponovo.",
  badRequestTitle: "Zahtjev nije ispravan",
  badRequest:
    "Obrazac nije poslat u očekivanom obliku. Otvorite stranicu za plaćanje ponovo.",
} as const;

/**
 * Our tokens' values (src/app/globals.css), copied: the gateway is another system and shares no stylesheet. The
 * layout — a narrow centred card under a bank line — is deliberately not our app's.
 */
const CSS = `
:root{--primary:#1f6b4a;--primary-hover:#18573c;--page:#f4f7f5;--card:#fff;--border:#d3dbd6;--fg:#16201b;--muted:#55625b;--negative-bg:#fbe5e2;--negative-text:#9e241c}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--fg);font:16px/1.5 system-ui,"Segoe UI",Arial,sans-serif}
.banner{position:sticky;top:0;margin:0;padding:.625rem 1rem;background:var(--negative-bg);color:var(--negative-text);border-bottom:2px solid var(--negative-text);font-weight:700;text-align:center}
main{max-width:26rem;margin:2rem auto;padding:0 1rem}
.bank{margin:0 0 .5rem;color:var(--muted);font-size:.8125rem;font-weight:600;letter-spacing:.06em;text-transform:uppercase}
.card{background:var(--card);border:1px solid var(--border);border-radius:6px;padding:1.5rem}
h1{margin:0 0 1rem;font-size:1.25rem;line-height:1.3}
dl{margin:0 0 1.5rem;padding:0 0 1rem;border-bottom:1px solid var(--border)}
dt{color:var(--muted);font-size:.8125rem}
dd{margin:0 0 .5rem}
dd.amount{font-size:1.5rem;font-weight:700}
label{display:block;margin-bottom:.25rem;font-weight:600;font-size:.875rem}
input{display:block;width:100%;height:2.75rem;padding:0 .75rem;border:1px solid var(--border);border-radius:6px;font:inherit;color:inherit;background:var(--card)}
input[aria-invalid="true"]{border-color:var(--negative-text)}
input:focus-visible,button:focus-visible,a:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
.hint{margin:.5rem 0 0;color:var(--muted);font-size:.875rem}
.error{margin:.5rem 0 0;color:var(--negative-text);font-size:.875rem;font-weight:600}
button{display:block;width:100%;height:2.75rem;margin-top:1.25rem;border:0;border-radius:6px;background:var(--primary);color:#fff;font:inherit;font-weight:600;cursor:pointer}
button:hover{background:var(--primary-hover)}
.cards{margin:1.5rem 0 0;padding:1rem 0 0;border-top:1px solid var(--border);font-size:.875rem}
.cards h2{margin:0 0 .25rem;font-size:.875rem}
.cards ul{margin:0;padding:0;list-style:none;color:var(--muted)}
code{font:inherit;font-variant-numeric:tabular-nums;color:var(--fg)}
p{margin:0 0 1rem}
a{color:var(--primary);font-weight:600}
`;

/**
 * Stricter than `html()`'s default: the one stylesheet is allowed by its hash instead of `'unsafe-inline'`, and
 * nothing else loads — no script at all. No `form-action`, for the reason given in response.ts.
 */
const PAGE_HEADERS: Record<string, string> = {
  "Content-Security-Policy": `default-src 'none'; style-src 'sha256-${createHash(
    "sha256",
  )
    .update(CSS)
    .digest("base64")}'; frame-ancestors 'none'; base-uri 'none'`,
  "X-Content-Type-Options": "nosniff",
};

/** `4242424242424242` → `4242 4242 4242 4242`, as people read a card. */
const grouped = (card: string) => card.replace(/(.{4})(?=.)/g, "$1 ");

/** Every page: the fixed banner first, then the bank line and one card. `body` is already escaped HTML. */
function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="sr-Latn-ME"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${CSS}</style></head>
<body><p class="banner" role="note">${escapeHtml(TEXT.banner)}</p>
<main><p class="bank">${escapeHtml(TEXT.bank)}</p>
<div class="card">${body}</div></main>
</body></html>`;
}

const page = (status: number, title: string, body: string) =>
  html(status, layout(title, body), PAGE_HEADERS);

const messagePage = (status: number, title: string, text: string) =>
  page(
    status,
    title,
    `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p>`,
  );

const notFound = () => messagePage(404, TEXT.notFoundTitle, TEXT.notFound);

/** The card form. `error` is one of our own texts; the number the buyer typed is never put back. */
function formPage(
  status: number,
  payment: GatewayPayment,
  error?: string,
): ApiResponse {
  const amount = formatMoney(BigInt(payment.amountCents));
  const described = error ? "card-error card-hint" : "card-hint";
  const body = `<h1>${escapeHtml(TEXT.payTitle)}</h1>
<dl><dt>${escapeHtml(TEXT.description)}</dt><dd>${escapeHtml(payment.description)}</dd>
<dt>${escapeHtml(TEXT.amount)}</dt><dd class="amount">${escapeHtml(amount)}</dd></dl>
<form method="post" action="/gateway/pay/${escapeHtml(payment.id)}" novalidate>
<label for="card">${escapeHtml(TEXT.cardLabel)}</label>
<input id="card" name="${CARD_FIELD}" type="text" inputmode="numeric" autocomplete="off" maxlength="32" required autofocus aria-describedby="${described}"${error ? ' aria-invalid="true"' : ""}>
${error ? `<p id="card-error" class="error" role="alert">${escapeHtml(error)}</p>` : ""}
<p id="card-hint" class="hint">${escapeHtml(TEXT.cardHint)}</p>
<button type="submit">${escapeHtml(TEXT.submit(amount))}</button>
</form>
<div class="cards"><h2>${escapeHtml(TEXT.testCards)}</h2><ul>
<li><code>${grouped(TEST_CARDS.success)}</code> — ${escapeHtml(TEXT.testCardSuccess)}</li>
<li><code>${grouped(TEST_CARDS.declined)}</code> — ${escapeHtml(TEXT.testCardDeclined)}</li>
</ul></div>`;
  return page(
    status,
    error ? TEXT.errorPrefix + TEXT.payTitle : TEXT.payTitle,
    body,
  );
}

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
      : TEXT.completedDeclined;
  const link =
    again.outcome === "completed"
      ? `<p><a href="${escapeHtml(again.redirectUrl)}">${escapeHtml(TEXT.back)}</a></p>`
      : "";
  return page(
    200,
    TEXT.completedTitle,
    `<h1>${escapeHtml(TEXT.completedTitle)}</h1><p>${escapeHtml(text)}</p>${link}`,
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
      ? formPage(200, payment)
      : completedPage(deps, payment);
  }

  const contentType = request.headers["content-type"] ?? "";
  if (!/^application\/x-www-form-urlencoded\s*(;|$)/i.test(contentType))
    return messagePage(415, TEXT.badRequestTitle, TEXT.badRequest);

  // The only place the card number exists: this variable → payWithCard. Never logged, stored or echoed.
  const cardNumber =
    new URLSearchParams(await request.readBody()).get(CARD_FIELD) ?? "";
  const result = deps.gateway.payWithCard(id, cardNumber);

  if (result.outcome === "not_found") return notFound();
  if (result.outcome === "completed")
    // Now, or already before (a double submit, the back button): the same redirect, nothing happens twice.
    return html(303, "", { ...PAGE_HEADERS, Location: result.redirectUrl });

  const payment = deps.gateway.getPayment(id);
  if (!payment) return notFound();
  return formPage(
    422,
    payment,
    cardNumber.trim() === "" ? TEXT.errorEmpty : TEXT.errorUnknownCard,
  );
}
