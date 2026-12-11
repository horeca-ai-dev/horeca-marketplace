# DESIGN.md — HoReCa B2B Marketplace design system

Working name: **HoReCa Marketplace** (rename freely). Audience: busy hotel/restaurant buyers, supplier catalogue managers, platform admins. Tone: **professional, calm, efficient** — a B2B work tool, not a marketing site.

> **Decision 012 (25.11):** the UI is in **Montenegrin (Latin)**; suppliers are created by the admin (no approval queue, no pending banner); the cart offers a **purchase mode per supplier group**; contracts, stock badges and a mock card gateway are MVP.

## Design direction *(D4-A0 — every screen follows it)*
Buyers do two jobs. When **shopping** they look and pick: images lead and the interface stays out of the way. When handling **orders, contracts and invoices** they read and decide: clarity leads and decoration disappears. Both modes share the same green, typeface and components, so it is one product — smooth, intuitive, a clean and predictable place for everything.

The rules below are written to be **checked**: a reviewer can answer each with yes or no. Live specimen: **`/dev/style`** (local and staging; 404 in production). Tokens: `src/app/globals.css`. Contrast: `src/lib/design/contrast.test.ts`.

## Principles
1. **Two modes, one product.** Shopping mode (catalogue, product, cart drawer): the image is the largest thing on screen. Operations mode (orders, contracts, invoices, ledger, every supplier and admin screen): text and numbers are, and there is no imagery or decoration at all — except a product's own photo where the product is the subject (the supplier's product table: a 32 px thumbnail; the product form: its images), which is content, not decoration.
2. **One green.** `--primary` is the only brand colour. A view contains **at most one solid green button**. No second accent colour.
3. **A badge never looks clickable.** Solid fills are for buttons only; statuses are a soft tint with a dot and a text label.
4. **Status is never colour-only** — every badge has a text label; stock and status are readable in greyscale.
5. **Trust in numbers** — prices always show the currency; net / VAT / total is explicit; amounts that stack in a column are right-aligned in tabular figures.
6. **Every screen has four states** — loading (skeleton), empty (with the next step), error, populated.
7. **Always show who you are acting as** — the active organization is visible on every authenticated screen.
8. **Labels say what the thing does.** No marketing filler, no decoration that carries no information.
9. **Mobile-first for buyers**, desktop-first for supplier / admin (still usable on a tablet).
10. **Accessible by default** — WCAG 2.1 AA, full keyboard use.

## Stack
Tailwind CSS + shadcn/ui (Radix) + lucide-react icons · React Hook Form + Zod for forms · TanStack Table for data tables · React Email for e-mail templates. Tokens live in `src/app/globals.css` (CSS variables + the Tailwind v4 `@theme`); Tailwind's default palette, shadows and font sizes are switched off there, so only the tokens below exist. No custom CSS unless a token cannot express it.

## How UI talks to the server (affects every screen)
- **Reads** happen in Server Components. **Filters, sorting and pagination live in URL search params** — every filtered catalogue or table view is a shareable link, and there is no client-side fetching layer.
- **Writes** go through Server Actions (next-safe-action). Every submit button shows a pending state (disabled + spinner) from the action status; results show as a toast or inline field errors (`fieldErrors` from the action).
- Errors shown to users come from the action's `message`; never show stack traces or internal IDs.

## Colour tokens
Names follow shadcn/ui where it has one. Components use the Tailwind utilities (`bg-surface`, `text-muted-foreground`, `border-input` …) — **never a raw hex value outside `globals.css`**.

| Token | Hex | Use |
|---|---|---|
| `--background` | `#FFFFFF` | Page, cards, inputs |
| `--surface` | `#F4F7F5` | Panels, sidebars, table header, row hover |
| `--well` | `#EAEFEC` | The neutral square behind every product photo |
| `--selected` | `#EEF5F1` | Selected table row, selected radio option |
| `--border` | `#D3DBD6` | 1 px separators (decorative) |
| `--input` | `#7C8A82` | Borders of controls (inputs, secondary buttons, radios) |
| `--foreground` | `#16201B` | Text, headings |
| `--muted-foreground` | `#55625B` | Secondary text |
| `--primary` | `#1F6B4A` | The primary button, links, active nav, focus ring (`--ring`) |
| `--primary-hover` | `#18573C` | Primary button hover / pressed |
| `--primary-foreground` | `#FFFFFF` | Label on a solid fill |
| `--destructive` / `-hover` | `#B3261E` / `#951F18` | Destructive button only |
| `--positive-bg` / `-text` | `#E2F1E9` / `#17593D` | Badge tone: positive |
| `--attention-bg` / `-text` | `#FBEFD3` / `#734C00` | Badge tone: attention; staging banner |
| `--negative-bg` / `-text` | `#FBE5E2` / `#9E241C` | Badge tone: negative; `-text` is also error text |
| `--neutral-bg` / `-text` | `#EAEFEC` / `#3F4B45` | Badge tone: neutral |
| `--progress-bg` / `-text` | `#E3ECF1` / `#2F4F63` | Badge tone: in progress (desaturated slate — **badges only**) |

**Green has two jobs** — brand, and "success / in stock". They never look alike: solid `--primary` = a button; soft `--positive-bg` with a dot and a label = a status.

### Contrast (WCAG 2.x, computed — the test fails if a pair drops below its minimum)
Only these pairs are allowed. Text minimum **4.5:1** (also for large text); control borders and the focus ring **3:1**.

| Foreground on background | Ratio | Use |
|---|---|---|
| `foreground` on `background` / `surface` / `well` / `selected` | 16.71 / 15.49 / 14.37 / 15.09 | Text |
| `muted-foreground` on `background` / `surface` / `well` / `selected` | 6.39 / 5.93 / 5.50 / 5.77 | Secondary text |
| `primary` on `background` / `surface` / `selected` | 6.44 / 5.97 / 5.82 | Links; focus ring (needs 3) |
| `primary-foreground` on `primary` / `primary-hover` | 6.44 / 8.51 | Primary button label |
| `primary-foreground` on `destructive` / `destructive-hover` | 6.54 / 8.44 | Destructive button label |
| `negative-text` on `background` | 7.71 | Error text under a field |
| `positive-text` on `positive-bg` | 7.10 | Badge |
| `attention-text` on `attention-bg` | 6.66 | Badge, staging banner |
| `negative-text` on `negative-bg` | 6.39 | Badge |
| `neutral-text` on `neutral-bg` | 7.84 | Badge |
| `progress-text` on `progress-bg` | 7.25 | Badge |
| `input` on `background` / `surface` | 3.61 / 3.35 | Control borders (needs 3) |

`--border` on white is 1.41:1 — it only separates; nothing depends on seeing it. Disabled controls are 50 % opacity and exempt (WCAG), so a disabled control always has a text reason next to it. A new pair is added to `CONTRAST_PAIRS` (`src/lib/design/contrast.ts`) before it is used.

**No organization-type colours, no violet, no AI purple.** Organization type is shown by label + icon ("Kupac · {firma}", "Dobavljač · {firma}", "Administrator platforme"); AI suggestions (stretch) use the neutral tone with the label "AI prijedlog". Dark mode: out of scope.

### Environment banner
Staging shows a thin full-width banner at the top in the attention tone: "STAGING — testni podaci". The environment name comes from runtime config passed by a Server Component (never a `NEXT_PUBLIC_*` variable). Production shows nothing.

## Typography
- **One grotesque sans family for everything: Schibsted Grotesk** (SIL Open Font License) — UI, tables, e-mails, invoice PDF. Chosen on 26.11.2026 on `/dev/style` over Hanken Grotesk.
- **Verified against the font files (26.11.2026):** contains **č ć š ž đ / Č Ć Š Ž Đ** (`latin-ext`) and **€** (`latin`); weight axis 400–900. Its digits are **proportional by default**; the `tnum` feature (`tabular-nums`) makes them equal width (1300 / 2048 units at weights 400–700) — noticeably wider, which is why tabular figures are limited to columns (rule below).
- **Loading:** the font is **committed as local files** (variable woff2, `latin` + `latin-ext`, with its **OFL licence file**) under `src/app/fonts/` and loaded with **`next/font/local`** in the root layout (`src/app/fonts.ts`: one `@font-face` per subset file, each with its `unicode-range`), exposed as `--font-app`. Builds never download fonts; the same files are embedded in the invoice PDF. Fallback: system-ui, Segoe UI, Arial.
- **Scale — six steps, nothing else** (px size / line height):

  | Step | Size | Weight | Utility |
  |---|---|---|---|
  | H1 (one per page) | 28 / 36 | 600 | `text-2xl` |
  | H2 | 22 / 30 | 600 | `text-xl` |
  | H3 | 18 / 26 | 600 | `text-lg` |
  | Body | 16 / 24 | 400 | `text-base` |
  | Small — tables, help text | 14 / 20 | 400 | `text-sm` |
  | Caption | 12 / 16 | 400 | `text-xs` |
- **One addition inside a side panel and inside a form section** *(D16-A2)*: a **section heading there is 16 / 24 medium** (`text-base font-medium` on the `h3` / `h4`) — the panel's title is the H2, and an 18 px semibold H3 would compete with it in 480 px. In the page flow H3 stays 18 / 26 semibold.
- **Three weights:** 400 regular, 500 medium (labels, table headers, badges), 600 semibold (headings, buttons, totals). No 700+.
- **Hierarchy from size and weight only.** Headings are upright, semibold, `--foreground`. No italics, no serif, no coloured or gradient headings, no uppercase letter-spaced labels, no letter-spacing changes at all.
- **Figures — two rules, no third case:**
  - **Tabular (`tabular-nums`) only where values stack in a column:** amount, quantity, date and number columns of tables (orders, sub-orders, ledger, import report), cart and checkout line amounts and totals, the invoice. These amounts are right-aligned.
  - **Proportional (the font's default) everywhere else:** catalogue tiles, the product page price, prices and numbers inside a sentence, badges, headings, the quantity stepper, the ledger balance sentence.
  - `MoneyText` is proportional by default and takes a `tabular` prop; `DataTable` amount columns and the cart / checkout summary set it; a `DataTable` column of digits that stays left-aligned (a tax ID) is marked `numeric` instead. A number that does not stack in a column — a count next to other counts, an upload percentage — stays proportional. Nobody writes `tabular-nums` by hand outside those components.
- Max prose line length ≈ 70 characters.

## Spacing, shape, borders, shadows, motion
- **Spacing:** 4-px grid; steps 4, 8, 12, 16, 24, 32, 48. Sections of a page are 32 px apart; fields in a form 16 px; inside a tile or card 12–16 px.
- **Radius: 6 px everywhere** (buttons, inputs, tiles, panels, badges, dialogs). The only exception is a full circle (badge dot, radio, spinner, avatar).
- **Separation by 1 px `--border` and spacing**, not by boxes: a section does not sit in a card unless it is a repeated item (tile, supplier group, radio option). The one exception is a **table's frame** (Operations mode → Tables).
- **Shadow: one (`shadow-float`), only on floating layers** — cart drawer, side panel, dialogs, menus, popovers, toasts. Nothing in the page flow has a shadow.
- **Control height 40 px** (44 px on touch devices, set by `--control-h`); table rows 56 px (buyer) / 40 px (supplier, admin).
- **Motion:** 120 ms (`--motion-fast`: hover, focus, colour) and 200 ms (`--motion-base`: drawer, sheet, panel, dialog), ease-out. **Nothing is slower than 200 ms**; nothing moves on hover (no lift, no scale); nothing animates by itself except a loading spinner. `prefers-reduced-motion: reduce` switches all transitions and animations off (global rule in `globals.css`).
- **Skeletons** have the exact size of the content they replace (same row height, same image square) — no layout shift when data arrives.
- **Focus:** 2 px `--ring` outline, 2 px offset, on every focusable element, keyboard focus only (`:focus-visible`). Never removed.

## Layout
- Breakpoints: `sm 360`, `md 768`, `lg 1024`, `xl 1280`. Container max 1200 px, side padding 16 px (32 px from `md`).
- **Header (all areas):** logo · search (buyers only — the catalogue is for buyers) · cart with count (buyer) · **org badge + org switcher** · account menu.
- **Header search (buyer):** a second header row of its own at every width, under the row with the navigation — full width below `md`, at most 672 px from `md`, left-aligned *(D19-A1: inline in the first row from `xl` it left the navigation too little room and its labels wrapped)*. Both rows have a fixed height (56 px + the box), and the Tab order is the visual one: logo, navigation, cart, organization, account, then the search box. The one exception to "label above": the label is visually hidden, a search icon sits in the field and the visible submit button ("Pretražite"; icon-only below `md`) names it — never a placeholder instead. On the catalogue a search keeps the filters and the sort (page 1, the history entry is replaced); from any other buyer page it opens the catalogue with only `?q=` (a new history entry). The header is in the page flow, not pinned: it scrolls away, so nothing on a page offsets for its height.
- **Org switcher:** lists the user's organizations with their type label; switching is an explicit action that redirects to that organization's home page (`/kupac`, `/dobavljac/porudzbine`, `/admin`). Hidden when the user has one organization.
- **Navigation:** one list per area (`src/components/domain/shell/nav.ts`). Buyer: a row in the header (the left side belongs to the catalogue's filter rail) whose labels never wrap — the organization badge is what gets cut. Supplier / admin: left sidebar on `--surface`. In every area the navigation is in a sheet below `lg` (1024) *(D19-A1: the buyer's was a row from `md`, where it left the organization badge no room)*. The sheet opens from a menu button at the start of the header. The active entry has `aria-current="page"`, the `--selected` tint, green text and semibold.
- **Page header** (`PageHeader`): the one H1, an optional sentence under it, an optional action on the right; the first section starts 32 px below.

### Shopping mode (buyer: catalogue, product page, cart drawer)
- **Catalogue:** a grid of image tiles, **2 / 3 / 4 columns** at `sm` / `md` / `xl` (1 column below 360). All state (query, filters, sort, page) in the URL.
- **Tile** (`ProductCard`): a **square** image on `--well` (photo `object-fit: contain`, so uneven supplier images look uniform) · name (max 2 lines) · supplier · stock badge · price with "bez PDV-a" (proportional figures) · **add button** · the „Uporedite“ checkbox (stretch S2). The add button is **secondary** (a grid holds many — the solid green button is reserved) and **turns into a quantity stepper** once tapped; at quantity 0 it turns back. **Out of stock** → the button is disabled and the badge says why. **Availability unknown does not disable it** *(changed on D8, 30.11)*: the badge is up to 5 minutes old and the checkout asks the supplier again, so a supplier API that is down for a moment must not make its whole catalogue impossible to add.
- **Filters:** a left rail from `lg`; below it a **bottom sheet** opened by a "Filteri" button. **Active filters are removable chips above the grid**, with "Poništite sve". Facet counts next to values.
- **Interpreted search** *(stretch S4, D18-A1; only while `AI_ENABLED`)*: a search of three or more words (or two with a digit) is also sent for an AI interpretation. The plain results show at once; meanwhile the summary line says „Tumačimo Vašu pretragu…" next to the count (`role="status"`; the page re-reads itself every 2 s, visible tab only) — in that line so nothing moves when it appears or goes. When the interpretation is ready the page replaces its URL with the filters it read (the history entry is replaced; the search box shows what the filters do not cover), and those filters come first in the chip area under the visible heading **„Protumačeno iz Vaše pretrage"** — the same removable chips as every other filter, no badge, no icon, no colour of their own. A filter the buyer then changes by hand moves to the ordinary chips; „Pretražite bez tumačenja" (a text link after the interpreted chips) searches the original sentence as plain text; „Poništite sve" clears both groups. A failed, late or refused interpretation leaves the plain search with **no message**. URL: `nl` = the request id, `nlq` = the sentence once applied (`src/lib/products/catalogue-interpretation.ts`); a link opened by another organization shows the same filters as ordinary chips.
- **AI attribute suggestion** *(stretch S3, D17-A1; supplier product form, only while `AI_ENABLED`)*: under the „Atributi" heading a secondary button „Predložite atribute iz opisa" and, under it, one status line that is always there (two lines high, `role="status"`): it says why the button is disabled (no category, a category without attributes, a description shorter than 20 characters) or what happened (failed, the hourly limit, the daily cap — always with „Popunite atribute ručno"). While waiting the button is disabled with a spinner and „Pripremamo prijedlog…"; the page re-reads itself every 2 s (visible tab only) and nothing moves. When the suggestion is ready, a summary on `--surface` with the neutral badge **„AI prijedlog"** appears above the fields (how many values, how many were dropped as invalid, „Zatvorite prijedlog") and **one row under each suggested field**: „AI prijedlog: {value}" with „Prihvatite", „Izmijenite" (fills the field and moves the focus into it) and „Odbacite" — secondary and ghost buttons, each with the field's name in its accessible name. A row never disappears and keeps its height: an accepted one offers „Vratite prethodnu vrijednost", a rejected one „Vratite prijedlog", a value the field already holds says „Već uneseno". Accepting only fills the form field — **nothing is saved until „Sačuvajte"**, the view's one green button. No icon, no colour of its own, no "accept all". A new category removes the suggestion (it belongs to one category); a changed description leaves it with the note „Opis ste izmijenili nakon ovog prijedloga." and „Zatražite novi prijedlog". URL: `ai` = the request id (`src/lib/products/attribute-suggestion.ts`).
- **Product page:** gallery on the left half; **price (proportional figures), stock, quantity and the add button pinned on the right** (sticky while the left side scrolls); attributes below as a **two-column specification list** (label left, value right, 1 px rows). On mobile: gallery, then the buy block, then the specification; the add button stays in a bar fixed to the bottom.
- **Prices on the product page and the cart** *(stretch S1, S1-A1; ADR 017)*: a buyer with an own price valid today sees it as the product page's price, with the label „Vaša cijena“ above it and, under the VAT line, „Osnovna cijena: 749,00 €“ and „Važi do DD.MM.YYYY.“ when the period ends — in words, never a struck-through amount alone. Otherwise the product's volume tiers follow the price as a short bordered list „Količinske cijene“ („od 3 kom“ left, the unit price right, tabular). **An own price hides the tiers** (it wins over them, so they would promise a price this buyer does not get). A cart-page line whose price is not the base price says „Vaša cijena“ or „Količinska cijena“ and the base price under its unit price. **Catalogue tiles keep the base price.** No discount percentages: the UI does no money arithmetic.
- **Compare** *(stretch S2, S2-A1)*: every tile and the product page's buy block have a checkbox „Uporedite“ (accessible name „Uporedite: {naziv}“). The selection — at most 4 products, kept for the browser tab — is stated in **one line that is always there** (above the grid; under the checkbox on the product page), so nothing moves when the first product is ticked: „Za poređenje izaberite do 4 proizvoda.“ → „Za poređenje izabrano: 1 od 4. Izaberite još jedan proizvod.“ → „Za poređenje izabrano: 3 od 4.“ with the text link „Uporedite izabrane“ (from two products) and a ghost „Poništite izbor“ — no green button. A fifth tick is not applied and a toast says „Možete uporediti najviše 4 proizvoda. Uklonite jedan iz izbora da biste dodali drugi.“; the checkboxes are not disabled (a disabled control needs its reason next to it — on every tile). The compare page (`/kupac/poredjenje?p=<id>,<id>`) is the `CompareTable`; its price is the buyer's price for one unit („Vaša cijena“ in words with „Osnovna cijena: …“ under it), tiers stay on the product page; removing a product replaces the history entry; fewer than two products → „Za poređenje izaberite najmanje dva proizvoda u katalogu.“ + „Otvorite katalog“.
- **Cart drawer:** adding an item slides in a drawer from the right (200 ms), **already grouped by supplier** with each group's sub-total, so the buyer keeps browsing. It is the one place in shopping mode with a solid green button ("Pregledajte korpu"). Full-screen on mobile.

### Operations mode (orders, contracts, invoices, ledger; all supplier and admin screens)
- **Tables** (`DataTable`): row height **56 px for buyers, 40 px for supplier / admin**; **5–6 visible columns by default** (admin may show more; everything else lives in the side panel); **amounts right-aligned in tabular figures**; header on `--surface`, 14 px medium; rows separated by 1 px, hover `--surface`; no zebra stripes. The scroll wrapper is `position: relative`. **A table responds to its own width, not the screen's** (container queries on its frame — next to the supplier sidebar a table is narrower than the viewport): below **1024 px** of frame width the columns marked `priority: "low"` go, below **896 px** the `"medium"` ones, below **768 px** it becomes stacked rows. Horizontal scroll is only the last resort, when the remaining columns still do not fit.
- **One frame per table** (`TABLE_FRAME`): 1 px `--border`, 6 px radius, **no shadow**; it holds the header, the rows (stacked rows on mobile) and a **footer bar** on `--surface` with the range („1–25 od 61") and the page buttons — never loose elements under the rows. The **empty state and the loading skeleton use the same frame** (and the skeleton draws the filter bar above it), so a table keeps its shape and position whether it is loading, empty or full.
- **Sort, page and filter changes replace the history entry** (the URL still holds the state — shareable, reload-safe): one Back leaves the page. Opening a row's side panel is the one change that adds an entry, so Back closes the panel.
- **Row → side panel:** clicking a row (or Enter on it) opens the detail in a panel on the right (≈ 480 px, floating shadow), the selected row gets `--selected`, **the list stays in view**. Esc closes it and returns focus to the row. The panel's state is in the URL. **One exception:** a supplier's row on the admin's commission screen opens that supplier's own page (`/admin/provizija/{supplierId}`), because its detail is a paged six-column table of ledger entries, which does not fit a 480 px panel *(D11-A2)*.
- **One visible action per row** (a text button), the rest in a "⋯" menu with an accessible name.
- **Purchase mode per supplier group** (`CartSupplierGroup`): **radio options that state the consequence in plain words** — title + one sentence saying what happens to the money. If direct is unavailable the option stays visible, disabled, **says why**, and offers **"Zatražite ugovor"** in the same place; while a request is pending it shows the request's status instead.
- **Checkout summary:** the total is **split into "Naplaćujemo sa Vaše kartice sada" and "Fakturišu Vam dobavljači"**, each with its amount, above the grand total; the amounts form one right-aligned tabular column. The one solid green button: "Potvrdite porudžbinu".
- **Invoice:** a **paper-like preview** (white sheet with a 1 px border on `--surface`, A4 proportions) and **one download button**.
- **Ledger:** the balance is stated **in words** — "Platforma Vam duguje 1.234,56 €" / "Dugujete platformi 1.234,56 €" (admin view: "Platforma duguje dobavljaču" / "Dobavljač duguje platformi"), never only + / −. Entry rows have a type label and state their direction in words too: two right-aligned amount columns, „U Vašu korist" (the platform owes the supplier more) and „Na Vaš teret", each amount without a sign (admin view: „U korist dobavljača" / „Na teret dobavljača"). The admin's per-supplier table states the balance the same way: two unsigned amount columns, „Platforma duguje" and „Dobavljač duguje"; a settled supplier has a dash in both („Izmireno" in stacked rows). Under the balance sentence, always (also at 0,00 €, so the block and its skeleton have one height): „Čeka plaćanje karticom: {iznos}" — card sub-orders that are in the balance but not paid by the buyer yet *(#200)*. The admin's payout follows what may be paid out now (the balance less that amount): the dialog names the maximum, and when all of the balance awaits card payment the button is disabled with „Isplata trenutno nije moguća: cijeli iznos čeka plaćanje karticom." next to it.
- **Empty states:** every table has a designed empty state — one sentence saying what will appear here and **one action that is the next step** (e.g. no orders → "Otvorite katalog").

### Mobile (below `md`)
The side panel becomes a **full-screen sheet**; tables collapse to **stacked rows** — by the table's own width (below 768 px), so also on a desktop half-screen next to the sidebar — (first column as the title, status badge and amount on the second line, the row action below); the cart drawer and the filter sheet go **full-screen** / bottom sheet. No horizontal page scroll at 360 px.

### Key layouts
- **Cart / Checkout:** left = supplier groups with lines, each with its **mode choice** and stock state; right = sticky summary (net, VAT, total, and the card / supplier-invoice split), delivery location select. A group whose supplier API is down shows "Dostupnost nepoznata" and is excluded; the rest can be ordered. If checkout reports changed prices / availability, show the changed lines and ask to re-confirm.
- **Payment return / status:** succeeded → order confirmation; declined / failed → reason + "Platite ponovo"; pending → a status that refreshes; the unpaid card part expires after 30 minutes (say so).
- **Payment return — nothing moves when a waiting state gets its result** *(D16-A1)*: the reason is one title and one text per gateway outcome (card declined, insufficient funds, 3-D Secure not confirmed, processing error, timeout); while the bank has not answered („Banka još obrađuje plaćanje") or we wait for the confirmation, the page re-reads itself every 2 s (visible tab only, at most one minute, then a note and „Provjerite ponovo" — last on the page) and has no green button; the message block keeps a minimum height that fits the longest text (six lines at 360 px), „Pogledajte porudžbinu" is always the first button and always secondary, and „Platite" / „Platite ponovo" — the one green — appears after it (to its right, under it at 360 px). The confirmation page and the buyer's order panel say the same reason above their „Platite ponovo".
- **Supplier price editor** (`/dobavljac/proizvodi/<id>/cijene`, stretch S1, S1-A1; linked from the product form's price section): the base price and the precedence in one sentence each (buyer price > volume tier > base). **„Količinske cijene“** — up to 5 rows („Od količine“, „Cijena bez PDV-a“, a ghost „Uklonite“), each row a fieldset „Nivo N“; „Dodajte nivo“ is secondary and, at 5 rows, disabled with „Najviše 5 nivoa.“ next to it; the whole list is saved by the page's one green button „Sačuvajte količinske cijene“. **„Cijene za kupce“** — a framed table (buyer, price, valid from, valid to or „bez roka“, a state badge „Važi“ / „Počinje kasnije“ / „Istekla“, a visible „Obrišite“ → confirmation with the destructive button); no sorting or paging, so no URL state. „Dodajte cijenu za kupca“ (secondary) opens a short dialog: buyer (only buyers with an active contract; with none the button is disabled and the reason with a link to the contracts is under it), price, „Važi od“ (today by default), „Važi do (neobavezno)“. A buyer price is never edited: delete and add. A price that is not below the base price gets a note, not an error. An archived product or a suspended supplier: read-only with the reason.
- **Members** (`/kupac/firma/clanovi`, `/dobavljac/firma/clanovi`, stretch S7, S7-A1, ADR 020; reached by the secondary „Članovi firme“ in the company page's header, back by „Nazad na firmu“ — no navigation entry): a framed table in the read's own order (owners first) — name (with „(Vi)“ on the viewer's row), e-mail, role („Vlasnik“ / „Član“), a state badge („Aktivan“ positive, „Pozvan“ attention, „Pozivnica istekla“ neutral) and „Link važi do“ (the date; „Istekao {date}“; a dash for an active member); no sorting or paging, rows open nothing. **The owner** has a visible ghost „Otkažite pozivnicu“ on invited / expired rows (→ confirmation with the destructive button) and, **under** the table so it never moves, the secondary „Pozovite člana“ → a short dialog (name, e-mail; submit „Pošaljite pozivnicu“ is the one green button) that then shows the set-password link once (`InvitedLinkOnce`). With an expired row, one line under the button says to cancel and invite again. **A member** sees the same table without buttons and the sentence „Samo vlasnik firme može pozivati članove i otkazivati pozivnice.“ There is no accept page: the invited person sets a password on `/nova-lozinka`.
- **Supplier sub-order detail** (side panel): status badge + only the legal transition buttons; items table; buyer / delivery info; history timeline. *(D12-A1)* The buttons sit under the facts and come from the state machine only: the next step („Potvrdite porudžbinu" → „Označite kao poslato" → „Označite kao isporučeno") is the panel's one green button, one click, no confirmation; a step that exists but must wait (shipping an unpaid card sub-order) stays **visible and disabled with the reason as text under the buttons**; „Otkažite porudžbinu" is secondary and opens a short dialog that requires a reason (1–500 characters) — the red button is only inside it. On the buyer's and the admin's order panel each sub-order card has only the secondary „Otkažite ovaj dio" (same dialog) while the machine allows it. After a change the page is read again; a stale page shows the reason in a toast and is read again too.
- **Admin overview** (`/admin`, D13-A2): a work list, not a dashboard — no figure tiles, no cards, no charts, no button (read-only). Three sections, 32 px apart, each an H2, one line under it, a short framed table and one line of text links: **„Isplate i provizija"** (the two debts in one sentence; the suppliers that can be paid out now or that owe commission, largest amount first, a row's name opens the supplier's ledger page; link „Provizija i salda", or „Svi dobavljači (N)" when more than five need action), **„Porudžbine"** (three counts written as links into `/admin/porudzbine` with that filter — „U toku", „Čekaju plaćanje karticom", „Povraćaj u toku"; the five newest orders, the number opens the order's panel; link „Sve porudžbine (N)"), **„Zatraženi ugovori"** (the count and the five newest requests; information only — the supplier answers, there is no admin contracts screen). **Every list has at most five rows and its frame always has the height of the header plus five compact rows** — full, shorter, empty (the empty sentence is centred inside the frame) or loading — so nothing on the page moves. For that these short tables **stay tables at every width** (the `medium` / `low` columns go as the frame narrows; names are cut to one line): the one exception to "stacked rows below 768 px", whose height depends on the content. It does not repeat the commission screen's four figures; failed supplier submissions, orders 30 d and GMV need a domain read first.
- **Admin commission:** four figures in a plain row separated by 1 px borders — exactly the ledger overview's (`listSupplierBalances`): „Platforma duguje dobavljačima" (Σ positive balances), „Dobavljači duguju platformi" (Σ negative balances), „Provizija platforme", „Isplaćeno dobavljačima" — + table (supplier, status, commission, paid out, platform owes, supplier owes; a row opens the supplier's ledger page) + under the table the default rate in words („Podrazumijevana stopa provizije: 8 %", with the sentence that it applies only to orders placed after a change and that suppliers with their own rate keep it) and a secondary „Promijenite stopu" that opens a short dialog. **Every form of the admin's ledger screens is a short dialog** (`LedgerDialog`): its submit is the view's one green button and is disabled while the action runs. *(Changed on D11-A2, 03.12: the first draft listed orders 30 d, GMV net and per-supplier sales and rate; the ledger does not hold those, and the screen calculates nothing itself — they need a domain extension first.)* Definitions (money-rules §4): commission per supplier = Σ commission of non-cancelled sub-orders (both modes); a supplier balance may be negative (direct-mode commission owed); "commission earned" = the same sum (no delivered-only split in the MVP); all figures come from the ledger.

## Badges — one set for buyer, supplier and admin
**Anatomy:** 24 px high, 6 px radius, tone tint, 6 px dot, 12 px medium label; no border, no icon, no hover, never a link. The label is short (≤ 24 characters); extra facts (a time, an amount of detail) go in a caption next to it. Five tones only: **positive · attention · negative · neutral · progress**.

| Entity | Status → tone · label |
|---|---|
| Sub-order | pending → attention · „Na čekanju" · confirmed → progress · „Potvrđeno" · shipped → progress · „Poslato" · delivered → positive · „Isporučeno" · cancelled → negative · „Otkazano" |
| Stock | in stock → positive · „Na stanju" · low stock → attention · „Malo na stanju" · out of stock → negative · „Nema na stanju" · unknown → neutral · „Dostupnost nepoznata" (+ caption „Provjereno u 14:32" on the product page). Buyers never see an exact quantity. Low and out of stock have different tones: out of stock blocks the purchase (the add button is disabled — the only stock value that disables it; unknown is checked again at checkout), so it is negative like the other "will not happen" states; low stock can still be bought, so it is attention |
| Card payment | created / pending → attention · „Čeka uplatu" · succeeded → positive · „Plaćeno" · failed → negative · „Odbijeno" · cancelled → negative · „Prekinuto" · expired → negative · „Isteklo" · refunded (partly / fully) → neutral · „Vraćeno 120,00 €" |
| Order | in_progress → progress · „U toku" · completed → positive · „Završeno" · cancelled → negative · „Otkazano" *(D4-A2)* |
| Order payment status | unpaid → attention · „Nije plaćeno" · paid → positive · „Plaćeno" · refund_due → attention · „Povraćaj u toku" · not_applicable → hidden (direct-only orders) |
| Contract | requested → attention · „Zatražen" · active → positive · „Aktivan" · rejected → negative · „Odbijen" · ended → neutral · „Okončan" |
| Purchase mode | direct → neutral · „Direktno" · platform → neutral · „Kartica" |
| Supplier submission | pending → neutral · „Slanje u toku" · accepted → positive · „Prihvaćeno" · rejected → negative · „Odbijeno" · failed → negative · „Slanje nije uspjelo" |
| Product | draft → neutral · „Nacrt" · active → positive · „Aktivan" · archived → neutral · „Arhiviran" |
| CSV import | uploaded → progress · „Otpremljeno" · validating → progress · „Provjera u toku" · validated → attention · „Čeka potvrdu" · importing → progress · „Uvoz u toku" · completed → positive · „Završeno" · failed → negative · „Nije uspjelo" · cancelled → neutral · „Otkazano". The worker is busy (progress) until the report waits for the supplier (attention: confirm or cancel) |
| Supplier organization | approved → positive · „Aktivan" · suspended → negative · „Suspendovan" · *enum-only, no flow:* pending → attention · „Na čekanju" · rejected → negative · „Odbijen" *(created as approved by the admin — no pending / rejected flow)* |
| RFQ (stretch) | open → progress · quoted → attention · accepted → positive · closed → neutral |

*(Sub-order states confirmed by decision 11. The catalogue (`status.<entity>.<value>` in `messages/`) is authoritative; `StatusBadge` maps every value to a tone in `status-map.ts`, and its test fails when a schema enum value has no badge.)*

## Components (`components/ui` or `components/domain`; built from D4-A1 / D4-A2)
| Component | Rules |
|---|---|
| Button | **primary** (solid green — at most one per view) / **secondary** (white, `--input` border) / **ghost** (green text, no border) / **destructive** (solid red, only inside a confirmation); 40 px (44 touch), 14 px semibold; pending state disables + spinner + a changed label ("Šaljemo…"); hover changes colour only |
| Input, Select, Textarea | label above (never placeholder-only), `--input` border, help text, inline error with icon + text in `--negative-text`, `aria-describedby`; wired through React Hook Form + Zod. **Required / optional** *(D16-A2)*: a required field's label ends with „(obavezno)" (regular weight, `--muted-foreground`; set by `required` on `TextField` / `Field`), an optional one with „(neobavezno)" — one word everywhere. A form in which every field is required (login, forgot / reset password, the IBAN form) shows no marker. Product attributes keep „(obavezno za aktiviranje)"; **a checkbox carries no marker**, required or not — it always has an answer (not ticked is „ne"), so it can never be missing |
| **Text link** (`TEXT_LINK`, `TEXT_LINK_QUIET` in `components/domain/text-link.ts`) | a link in the page flow: **always underlined** (4 px offset) — never only on hover —, green, or the text's own colour where a name is also a link (cart line, breadcrumb, ledger reference); at least **44 px high on touch devices**; one definition, no class string per screen. Not for a table row's title link (the row is the target) |
| **OrgBadge / OrgSwitcher** | type label + icon + company name, no type colour; current org always visible |
| **MoneyText** | formats `1.234,56 €`; proportional figures by default, `tabular` prop (tabular figures, right-aligned) for amount columns and totals; "neto" / "PDV" / "ukupno" labels when ambiguous; formatting only — never calculates |
| **StatusBadge** | from the badge table; one component for every status in every area |
| DataTable (TanStack Table) | densities `comfortable` / `compact`; sticky header; sortable columns; row click → side panel; one visible action + menu; pagination; designed empty state; skeleton rows of the same height; column `align: "end"` (right-aligned, tabular) or `numeric` (tabular only); column `priority` (low / medium columns hide as the table narrows) and stacked rows below 768 px of its own width; `scope` attributes; sort / page / filter / open row in the URL |
| **SidePanel** | detail of the selected row; floating; Esc closes, focus returns; full-screen sheet on mobile |
| **ProductCard** | the tile above: square image on `--well` (lazy, `srcset` with the 3 WebP sizes), name (2 lines max), supplier, stock badge, price (net + "bez PDV-a"), add button → QuantityStepper |
| **FilterRail / FilterSheet** | category tree, price range, supplier checkboxes, attribute filters generated from the category schema, facet counts; price filter uses the base net price (S1 buyer-specific prices are shown but not filterable); active filters as removable chips above the grid; "Poništite sve" |
| SearchBox | typo-tolerant search (Meilisearch); suggestions optional; submitting writes `?q=` to the URL |
| QuantityStepper | − / quantity + unit / +; respects the minimum order quantity; buttons have accessible names; validation message. Where − can switch off (product page, cart line) the line under it always states the limit — „Najmanja količina: 6 kom, u koracima od 6." — and at the top „Najveća količina: …" *(D16-A2: a disabled button has a text reason)* |
| **CartDrawer** | slides in on add; lines grouped by supplier with sub-totals; full-screen on mobile |
| **CartSupplierGroup** | lines per supplier with sub-total — mirrors the future sub-orders; **mode radio options** (above): contract active → direct or card; no contract → card + "Zatražite ugovor"; contract requested → card (with the request's status); stock unknown → group blocked with a reason |
| **Stock badge** | not a component of its own: `<StatusBadge entity="stock" … />` with the contract's four values (`STOCK_BADGES`); the product page adds a "Provjereno u HH:MM" caption next to it; never a filter in the MVP |
| **ContractStatus** | status badge + the one next action for the viewer (request / accept / reject / end) |
| **InvoicePreview** | paper-like sheet + one download button |
| **LedgerBalance** | the balance sentence in words + amount |
| StepperTimeline | sub-order history (event, time, actor), oldest first, **only what happened** — never future steps (a sub-order can be cancelled from two statuses). Each step is text: the status reached (the badge's label; the first is „Naručeno"), a caption „04.12.2026. u 14:32 · Dobavljač" (the side: Kupac / Dobavljač / Platforma / Automatski — never a person), and a cancellation's „Razlog: …" (a system code in words). An 8 px dot per step joined by a 1 px `--border` line; dots are neutral (`--input`, the latest `--foreground`, `aria-current="step"`) — no badge tone and no green, so a step never looks like a status badge or a button |
| FileDropzone | CSV and images; shows limits; accessible fallback button; images upload through the app with progress |
| **ImportReport** | counts (total / valid / failed), error table (row, column, message), "Preuzmite CSV sa greškama", primary action "Uvezite N ispravnih redova"; import runs as a job → show progress / status |
| Toast / Alert | success, error, info in the badge tones; errors persist until dismissed. A change whose own control disappears is confirmed by a toast — a removed cart line: „Proizvod je uklonjen iz korpe." (no product name: the sentence would need its gender) |
| EmptyState | one sentence, one action (the next step); no illustration |
| **CompareTable** (stretch S2, S2-A1) | up to 4 products side by side, a column per product (photo, name → product page, „Uklonite iz poređenja“); rows = supplier, price, VAT, availability, minimum quantity, brand, then the attributes — **the union over the products' categories**, „—“ (read as „Nema podatka“) where a product has none; a row whose values are not all the same says „Razlikuje se“ under its label, not colour only. One frame; when the columns do not fit, the table scrolls sideways inside the frame with the first column pinned (112 px; a product column ≥ 148 px) and the scrolling area is focusable |
| **GatewayTestBanner** (in `mock-services`) | fixed, full-width, negative tone: "TEST — ne unosite pravu karticu"; always visible on the hosted card page — the only thing on that page in one of our tones (the rest is the fictional provider's own look, see Screens → Mock gateway) |
| **SetPasswordLinkOnce** (admin) | shows a new supplier's set-password link once with a copy button and a warning that it will not be shown again |
| **InvitedLinkOnce** (members page, S7-A1) | the same for an invited colleague, inside the invite dialog: warning, read-only field, „Kopirajte link“ as the dialog's one green button, „Zatvorite“ secondary; closing the dialog drops the link |
| **AiSuggestion** (stretch) | neutral badge "AI prijedlog", per-field accept / edit / reject, never auto-saves |

**Icons:** one outline set — **lucide**, stroke 1.5 px, sizes 16 / 20 / 24, colour inherited from the text; decorative icons `aria-hidden`. **Never emoji**, never a second icon set, never filled icons.

## States (every screen)
| State | Rule |
|---|---|
| Loading | skeleton with the final dimensions (table: rows of the table's height; grid: square tiles); no spinner for page content — spinners only inside a pending button |
| Empty | EmptyState: what will be here + the next step as one action |
| Error | what happened + what to do, from the action's `message`; a retry action where one exists; never a stack trace or an internal ID. Pages read through `loadPage()`: not found → the area's not-found page (404); forbidden → `ForbiddenPage` in place; conflict / invalid input / anything else → the area's error page (one next action) |
| Populated | real seed data in every screenshot and demo |
| Pending action | the button is disabled, shows a spinner and a changed label; the rest of the form stays readable |
| Disabled | 50 % opacity **and** a text reason next to the control |

## Screens
*Mode per area: buyer catalogue / product / cart drawer = **shopping mode**; everything else = **operations mode** (lists are a table + side panel unless stated).*

| Area | Screens |
|---|---|
| Public (only these — everything else requires login) | Login, Register (**buyer company only** + company data in one form), Forgot/reset password, Set password (link from the admin, for new suppliers), "Complete company setup" (buyers; shown only if a user exists without an organization) |
| Buyer (`/kupac`) — the catalogue is for buyers only | Catalogue (image-tile grid, filter rail / bottom sheet, active-filter chips, stock badges), Product detail (gallery left, pinned buy block right, two-column specification; stock badge; **for a buyer only:** the contract state with this supplier and its one next step — no contract → „Zatražite ugovor" (a short dialog with an optional note), requested → „Zatražen" + „Zahtjev poslat.", active → „Aktivan"; there is no separate supplier company page for buyers), Cart drawer (opens on add, grouped by supplier), Cart (mode radio options per supplier group), Checkout (location + mode per group + summary split into card now / invoiced by suppliers → gateway for the card part), Payment return / status ("Pay now" if the payment could not start), My orders (table, 56 px rows → side panel), Order detail (mode + payment status per sub-order; pro-forma as a paper-like preview with one download button, platform part only), **My contracts** (table → side panel), Company profile & delivery locations |
| Supplier (`/dobavljac`) | *No dashboard in the MVP (D16-A2): a supplier's home is the sub-orders list — login, the set-password flow and the organization switcher go straight to `/dobavljac/porudzbine`, the logo leads there, and `/dobavljac` itself only redirects (a dashboard needs domain reads first).* My products (compact table / edit with attribute form; stock comes from our API, not editable here), CSV import (+ report), Sub-orders (compact table → side panel with the legal actions, mode, "order paid?" status, supplier-API submission status; **no pro-forma download** — it lists other suppliers' lines), **Contract requests** (`/dobavljac/ugovori` — inbox: „Prihvatite" as the row action, „Odbijte" in the row menu, each a short dialog showing the buyer's note in full) — the inbox is part of the contracts list (compact table → side panel, status filter; „Okončajte" in the row menu of an active contract for the owner, D12-A3), Ledger (balance stated in words + entries; direct-mode commission owed), Company profile & bank details (owner) |
| Admin (`/admin`) | Overview, Suppliers (compact table + **"Create supplier"** → set-password link shown once; *D16-A0:* the form is its own page, `/admin/dobavljaci/novi`, not a dialog — ten fields; rows open nothing, the table shows all there is to read; on the link view „Kopirajte link" is the one green button), Categories (tree: add / rename / deactivate — attribute definitions come from the seed), Commission & ledgers (+ **record supplier payout / adjustment**, **record commission payment** for direct mode), All orders (payments read-only; sub-orders whose supplier submission failed are flagged) |
| Mock gateway (`/gateway/`, `mock-services`) | **Not our design system** *(D17-A3)*: the page belongs to a fictional payment provider, „Komovi Pay" — indigo `#4338CA` on grey-blue `#F3F4F8`, system font, 12 px panel radius; none of our green, no real card or bank names or logos. Phone first (one column: summary — merchant, order, amount, „Nazad na prodavnicu" — then the form, then the collapsible „Test kartice" panel with „Popunite" buttons); from 832 px the summary sits left of the form. Fields: „Ime i prezime na kartici", „Broj kartice" (grouped in fours while typing; „Test kartica — …" under it), „Važi do (MM/GG)", „CVC"; errors under each field, focus on the first; the one button „Platite X,XX €" turns grey with „Obrađujemo plaćanje…" while sending. Contrast ≥ 4.5 : 1 for all text; the spinner of the waiting page stands still under `prefers-reduced-motion`. Hosted card page with the **test banner** (test cards: success, declined; since D15-A2 also 3-D Secure — a challenge step with „Potvrdite plaćanje“ / „Odbijte potvrdu“ —, insufficient funds, processing error and timeout — a „Obrada plaćanja je u toku“ page that reloads itself; README → "Mock card gateway: test cards and outcomes"); gateway admin page behind basic auth ("replay last callback") |
| Stretch (order in `TASKS.md`: S3 → S4 → S1 → S5) | AI suggestion UI, NL-search chips, price tiers & buyer prices, RFQ screens; only if time: Product compare, Members & invitations |
| After the project (not scheduled) | Audit-log viewer, Jobs page, attribute-definition editor, supplier suspend / reinstate screens |

**The catalogue and all prices are visible only after login (B2B).** Which org types may browse it is defined in the permission matrix.

## Documents and e-mails
- **Pro-forma invoice PDF:** an HTML template rendered by Playwright in the worker. A4 portrait, print CSS (`@page` margins), table header repeated on every page, "Page X of Y" in the footer, fonts embedded (the UI typeface, same local files), money tabular and right-aligned. **One pro-forma for the platform part of an order, issued by the platform** — created once at checkout, only for the **platform (card) sub-orders**; orders without a platform part get none (platform IBAN, suppliers as sections with their legal data and VAT summary, VAT summary per rate 21 / 15 / 7 / 0 %), marked "PRO-FORMA — not a fiscal invoice" in Montenegrin. Simple layout, editable later (M4). Generated **once** and stored — never regenerated; "paid" is shown on the order page. After a cancellation the PDF keeps the original total; the order page shows the amount due.
- **E-mails (React Email):** plain, single-column, max width 600 px, logo, one primary action button (solid `--primary`), system font stack as fallback, plain-text alternative. Templates (Montenegrin): order confirmation (buyer), new sub-order (supplier), status change, payment succeeded / failed / expired, sub-order rejected by the supplier API (+ refund), contract request (supplier) and decision (buyer), set password (new supplier), password reset; invitation (S7, only if time). All e-mails land in the Mailpit inbox in every environment.

## Content and copy
- Language: **Montenegrin (Latin)** for the UI, e-mails, invoice PDF, validation and domain error messages and CSV reports — all strings in `next-intl` message catalogues, none hard-coded (the `/dev/style` specimen is the one exception). Code, logs and docs in English; an English UI only if time allows. *English text in this document describes; quoted „…" text is the wording.*
- **Formal "Vi"**, capitalised (Vi, Vas, Vam, Vaš). Ijekavian forms (provjereno, cijena, uspjelo).
- **Short labels that say what the thing does.** Buttons are verbs in the formal imperative: „Potvrdite porudžbinu", „Dodajte", „Zatražite ugovor", „Preuzmite PDF", „Uvezite 112 ispravnih redova". Navigation and headings are nouns: „Porudžbine", „Ugovori", „Fakture".
- **Money** `1.234,56 €` (dot for thousands, decimal comma, space, €) · **dates** `DD.MM.YYYY` (26.11.2026) · **times** 24 h `HH:MM` · decimal comma in the UI, dot in data.
- Fixed wording (use exactly this):

  | Where | Wording |
  |---|---|
  | Mode option: card | „Platite odmah karticom" — „{iznos} naplaćujemo sa Vaše kartice čim potvrdite porudžbinu." |
  | Mode option: direct | „Dobavljač Vam fakturiše direktno" — „Plaćate dobavljaču po uslovima Vašeg ugovora. Platforma Vam ne naplaćuje ništa." |
  | Direct unavailable | „Nije dostupno: za direktnu kupovinu potreban je aktivan ugovor sa dobavljačem." + „Zatražite ugovor" |
  | Checkout split | „Naplaćujemo sa Vaše kartice sada" · „Fakturišu Vam dobavljači" |
  | Ledger balance | „Platforma Vam duguje {iznos}" · „Dugujete platformi {iznos}" · „Stanje je izmireno: 0,00 €" |
  | Ledger balance (admin) | „Platforma duguje dobavljaču {iznos}" · „Dobavljač duguje platformi {iznos}" · „Stanje je izmireno: 0,00 €" |
  | Price note | „bez PDV-a" |
  | Stock | „Na stanju" · „Malo na stanju" · „Nema na stanju" · „Dostupnost nepoznata" |
- Error messages say what happened and what to do („Red 14: cijena mora biti pozitivan broj"). Never blame the user; never show internal IDs or stack traces.

## Accessibility checklist (per screen)
Keyboard reachable in logical order · visible focus ring (2 px `--ring`, offset 2) · labels for every control · headings in order · images have alt text · status not colour-only · touch targets ≥ 44 px · forms announce errors (`aria-live="polite"`) · tables have headers · contrast ≥ 4.5:1 for all text (only the pairs in the contrast table) · no content only on hover. Run axe/Lighthouse before each gate.

## Images
Product images: JPEG / PNG / WebP up to 5 MB on upload; the worker creates **3 WebP sizes (320 / 640 / 1280 px wide)**; pages use `srcset` + `sizes` so the browser picks the smallest that fits. Shown in a **1:1 square on `--well`** with `object-fit: contain` (nothing is cropped; uneven photos look uniform); the same square with a neutral placeholder when the image is missing or still processing. In operations mode a product photo appears only as the 32 px thumbnail of the supplier's product table and in the images section of the product form. No other imagery anywhere in the product: no illustrations, no stock photos, no decorative backgrounds.

## Do not use
These are the generic AI-design patterns this product avoids. A PR that contains one is not done.
- Italic or serif emphasis on words in headings; serif display headings.
- Cream or beige backgrounds; terracotta or orange accents.
- Inter as the default typeface.
- Gradients of any kind (including gradient text and purple-to-blue fills).
- Glass / blur, glows, soft shadows under every card.
- Everything in large-radius rounded cards; cards with a coloured left border stripe.
- Tiny uppercase letter-spaced labels above headings; pill badges above a title ("New", sparkles).
- A centred hero with a big headline and two buttons; three-column icon / title / blurb rows.
- Emoji as icons or bullets.
- Hover effects that lift or scale cards.
- More than one solid green button per view.
- Colour as the only signal for stock or status.
- Marketing filler copy — labels say what the thing does.

Also not allowed (project rules): placeholder-only labels · custom CSS for one-off tweaks · raw hex values or Tailwind default colours in components · modals for long forms · `NEXT_PUBLIC_*` config in components.

## Folder structure (UI)
```
src/components/ui/        # shadcn primitives (Button, Input, Table…)
src/components/domain/    # ProductCard, FilterSidebar, MoneyText, StatusBadge, OrgSwitcher, ImportReport…
src/app/(public)/         # auth pages only
src/app/kupac/  src/app/dobavljac/  src/app/admin/   # guarded by org type (buyer, supplier, platform)
src/server/email/templates/   # React Email
src/lib/format.ts         # money/date formatting (display only)
```
