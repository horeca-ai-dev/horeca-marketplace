# HoReCa B2B Marketplace — diagrams v4 (24.11.2026)

The complete, current set of diagrams for the system as decided in decisions 1–11.
**Source of truth:** `horeca-decisions-9-11` (Drizzle schema, rls.sql, permission-matrix.md, money-rules.md) and the
planning documents of Member A (CLAUDE.md, DESIGN.md, TASKS.md). Every picture here is generated from those sources:
the ERD from the Drizzle snapshot, the matrix from permission-matrix.md, the wireframe numbers from the money rules
(asserted in code). Diagrams v1–v3 are obsolete — they describe an earlier design (own users/sessions, REST API,
Postgres search, ledger on delivery, public catalogue).

| # | File | What it shows |
|---|---|---|
| 01 | `01-erd-complete.png` (+ `.svg`, `.pdf` for zooming) | **All 30 tables of the database** (migration 0011) — 7 Better Auth, 3 identity, 6 catalogue + stock, contracts, 7 cart & orders, 3 card payments, 3 finance — with every column, key and foreign key. FKs to `organization` / `user` are written in the column (“→ organization”) instead of drawn, to keep it readable. The stretch tables are not in the database yet: see 10 |
| 02 | `02-sitemap.png` (+ `.svg`) | Every route in `src/app` by area (public, buyer, supplier, admin), the mock gateway's two pages, the placeholder `/dobavljac` page, “Create supplier” (planned, D16) and the stretch screens |
| 03 | `03-wf-catalogue.png` | Buyer catalogue: typo-tolerant search “frizider”, category subtree, facets with counts, generated attribute filters, “also offered by another supplier” (same GTIN) |
| 04 | `04-wf-checkout.png` | Cart & checkout = money example **E5** (3 suppliers → 3 sub-orders, 2.403,06 €, one platform pro-forma) |
| 05 | `05-wf-supplier-dashboard.png` | Supplier A (owner): sub-orders with only the legal transition buttons, ledger balance split (earned / pending / ready for payout), CSV import report |
| 06 | `06-wf-admin-commission.png` | Admin commission & ledgers: KPI tiles, per-supplier table, default rate, proposed “record buyer payment” panel |
| 07 | `07-permission-matrix.png` | The final permission matrix (decision 9) with the ✏ changes |
| 08 | `08-erd-catalogue.png` (+ `.mmd`) | Catalogue ERD with column notes (decision 10) + the stock cache `product_stock` (decision 012) |
| 09 | `09-erd-orders.png` (+ `.mmd`) | Orders & money ERD with column notes (decision 11) + contracts and card payments (decision 012) |
| 10 | `10-erd-stretch.png` (+ `.mmd`) | Stretch tables S1, S5, S6 |
| 11 | `11-state-suborder.png` (+ `.mmd`) | Sub-order state machine, who triggers what, e-mails, ledger effects, derived order status |
| 12 | `12-checkout-sequence.png` (+ `.mmd`) | Checkout transaction step by step (RLS context, locks, revalidation, after-commit jobs) |

Also in this folder (Mermaid sources + PNG): `architecture` (system overview incl. the public proxy, Tailscale and the media
volume), `cicd` (pipeline), `deployment` (server layout: friend's public proxy → Tailscale → our Nginx, GitHub deploy via
the Tailscale GitHub Action, media volumes, backups). The former `erd-identity` is superseded by the identity part of `01-erd-complete` (REVIEW-FINDINGS F8).
The decision diagrams that were inside `decisions-9-11/diagrams/` are the same as 08–12 here and were removed there,
so there is one copy of each diagram.

**Numbers in the wireframes agree with each other:** Hotel Main's order 2.403,06 € (checkout) = its sub-order
ORD-2026-000123-1 (1.590,00 € net, commission 127,20 €) on the supplier dashboard = the first unpaid order on the admin
screen; supplier balances on W3 and W4 are the same ledger sums (A: 7.022,39 €; total owed 13.116,16 €; commission
earned 878,85 €).

`sources/` contains the generators (`erd_v4.py`, `wireframes_v4.py`, `matrix_v4.py`, `sitemap.dot`) and the HTML of the
wireframes. `erd_v4.py` reads the repository's newest Drizzle snapshot; `sitemap.dot` is written by hand from the routes in
`src/app`; the wireframe and matrix generators still read the original decisions zip.

**Regenerate 01 and 02** (Graphviz in a throwaway container, nothing to install; Inter is the font; from the repository root,
in Git Bash):

```
python docs/diagrams/sources/erd_v4.py src/server/db/migrations/meta/<NNNN>_snapshot.json docs/diagrams/sources --no-render
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD/docs/diagrams:/w" -w /w alpine:3.22 sh -c "apk add --no-cache graphviz font-inter >/dev/null && \
  dot -Tpng -Gdpi=110 sources/erd-complete.dot -o 01-erd-complete.png && dot -Tsvg sources/erd-complete.dot -o 01-erd-complete.svg && \
  dot -Tpdf sources/erd-complete.dot -o 01-erd-complete.pdf && \
  dot -Tpng -Gdpi=110 sources/sitemap.dot -o 02-sitemap.png && dot -Tsvg sources/sitemap.dot -o 02-sitemap.svg"
```

The script stops with an error if the snapshot has a table that is not in one of its groups — add the table to `GROUPS`.

## Status after the reviews (24.11.2026)
- **Current and edited to match the plan:** `architecture`, `cicd`, `deployment`, `08-erd-catalogue`, `09-erd-orders`, `11-state-suborder`, `12-checkout-sequence` (`.mmd` + PNG). Overrides are listed in `docs/decisions-9-11/APPLIED.md`.
- **Updated again on 26.11 (D4-B4), after migrations 0003–0005:** the `.mmd` sources of `08-erd-catalogue`, `09-erd-orders`, `11-state-suborder` and `12-checkout-sequence` now match the real schema and decision 012 (purchase mode per sub-order, no `orders.payment_method`, `not_applicable`, `commission_payment`, pro-forma for the platform part only, shipping waits for payment, system cancellation, S3 object keys, card payment and supplier submission after commit). The PNGs of these four were **re-rendered from the `.mmd` on 26.11** (mermaid-cli 12.2.0, local Chrome): `pnpm dlx @mermaid-js/mermaid-cli@12.2.0 -p <puppeteer config with "executablePath" of Chrome> -i docs/diagrams/<name>.mmd -o docs/diagrams/<name>.png -b white -s 2` (run it with `PUPPETEER_SKIP_DOWNLOAD=1`; version 12 has no `-w`). Re-render after every change to a `.mmd`; if a picture and its `.mmd` disagree, the `.mmd` is right.
- **Updated on 05.12 (D14-B3), for decision 012:** `01-erd-complete` regenerated from the repository's schema (migration 0010: 30 tables, 58 foreign keys; contracts, card payments, stock, `sub_orders.mode` / `supplier_submission`; no `invoice_counters`, no `thumb_key`, no placeholder columns); `02-sitemap` redrawn from the routes in `src/app` (buyer-only registration, contracts, the gateway pages, “Create supplier” planned for D16; no approval queue, no pending banner, no supplier catalogue browsing); `08-erd-catalogue` gains `product_stock`; `09-erd-orders` gains `supplier_agreements`, `payments`, `payment_events` and the `order_payments → payments` foreign key. PNGs (and the SVG / PDF of 01, the SVG of 02) re-rendered.
- **Updated on 06.12 (D16-B1):** `01-erd-complete` regenerated from the 0011 snapshot — `payments.failure_code` (ADR 015).
- **Partly outdated — read with `APPLIED.md`:** `05-wf-supplier-dashboard` (shows the dropped pending / earned / ready-for-payout split), `07-permission-matrix` (catalogue row; the matrix in `docs/decisions-9-11/permission-matrix.md` is the truth), `10-erd-stretch` (unchanged, still valid).
