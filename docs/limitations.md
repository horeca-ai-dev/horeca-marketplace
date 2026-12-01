# Known limitations

The project's **serious** limitations in one place: legal and tax questions we have not verified, shortcuts the MVP takes on
purpose, and risks a real launch would have to solve. It is read by the mentors and before the demo.

**Rules**
- Only real, larger problems: something that could cost money, break the law, lose data, mislead a user, or would block a
  real launch. Small technical details (an edge case of the CSV export, an image size) stay in code comments or in the
  README's "Smaller technical notes".
- A PR that **creates** such a limitation adds it here; a PR that **fixes** it removes the line.
- Each item says what is missing, why it matters and, where known, what would fix it or who decides.

## 1. To verify with an accountant or a lawyer

- **Holding the buyers' money.** In platform mode the buyer pays the platform and the platform pays the supplier later.
  Holding third-party funds is a regulated activity (payment institution / escrow rules) and needs legal review before
  any real money flows. Today no real money flows (mock gateway).
- **VAT and invoices.** VAT rates (21 / 15 / 7 / 0 %), the tax-ID (PIB) rules and half-up rounding are configuration
  taken from our own reading, not checked by an accountant ([money-rules.md](specification/money-rules.md)). **VAT on
  the platform commission is not modelled at all.** The content of the pro-forma (what Montenegrin rules require on it)
  is not verified either.
- **No fiscalization, only pro-formas.** The platform issues pro-formas, never fiscal invoices (no connection to the Tax
  Administration). Pro-forma numbers come from a database sequence and **can have gaps** — accepted for a pro-forma; a
  real invoice would need gapless numbering and fiscalization. Direct sub-orders are invoiced by the supplier outside
  the platform.
- **Commission in direct mode** is charged at order placement and netted against the supplier's platform payouts
  (decision 012 §14) — a business rule still to confirm with the mentors.
- **Personal data.** We store names, e-mail addresses and company data, but there are no terms of use and no privacy
  notice (Montenegrin personal-data law). Needed before real users.
- **Real supplier data.** Product data was scraped from two real Montenegrin suppliers into a private, uncommitted seed.
  Production uses fictional supplier names and closed registration unless those companies agree.

## 2. Limitations of the MVP

- **No real payments, payouts or e-mail.** The card gateway and the supplier APIs are mocks (test cards only, state in
  memory, reset on every restart). E-mails go only to the Mailpit inbox, so a new supplier's set-password link is handed
  over by the admin.
- **Stock can be out of date.** The badge comes from a cache refreshed every 5 minutes. The checkout asks the supplier
  again, but if the supplier does not answer within 2.5 s the buyer sees "unknown" and **can still order**.
- **A supplier that never answers an order.** A direct sub-order is sent to the supplier's API up to 5 times, a minute
  apart. After the last failed attempt it is only marked `failed`: nothing is cancelled automatically and the buyer is
  not told — the admin has to act.
- **The supplier is e-mailed about a platform sub-order before the card is paid.** The unpaid part expires after 30
  minutes, so a supplier may prepare an order that never gets paid. To fix: send that e-mail only after the payment is
  confirmed (planned with D11-B2).
- **Refunds** happen only by cancelling a paid platform sub-order before shipping; there is no separate refund action.
- **Buyers cannot be suspended**, only suppliers.
- **No rate limits on uploads, and a weak one on password reset.** The per-hour limits of the permission matrix (CSV
  imports, images) are not implemented (no Redis); the password-reset request has only Better Auth's general limit, so
  somebody can send many reset e-mails to a known address.
- **Files without a database row are never cleaned up.** An image or CSV file is stored before its row (no storage
  call inside a transaction); a crash in between, or a cancelled import, leaves the file in the bucket.
- **One currency (EUR), Montenegrin UI only.**
- *(Every stretch feature not finished by the feature freeze goes here.)*

## 3. Infrastructure risks

- **One server for everything.** Staging and production share one server; a server outage takes both down.
- **Backups on the same server.** A disk failure loses data and backups together. Media files live in a single-node
  Garage (no redundancy beyond the nightly copy, which is on the same server too).
- **A friend's server in front.** The public proxy terminates HTTPS, so it could see the traffic, and if it is down the
  site is down. Fine for a demo with fake data, not for real customers.
