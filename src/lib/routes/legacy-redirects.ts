/**
 * The English page addresses the app had until D18-A2 → their Montenegrin addresses. next.config.ts answers every
 * entry with a permanent redirect (308), so links that are already out keep working: sent e-mails (order, contract,
 * set-password — up to 7 days), bookmarks, and a card payment started before the deploy (the gateway returns to the
 * old payment page for up to 30 minutes).
 *
 * - Next.js passes the query string through (`?open=…`, `?token=…`, the gateway's `?payment=…&status=…`).
 * - The first match wins: the exact entries come first, an area's catch-all last.
 * - /admin keeps its name, so it has explicit entries only — an `/admin/:path*` entry would redirect to itself.
 * - /api, /media, /gateway and /dev did not change and are not here.
 *
 * A plain module without imports: next.config.ts loads it before the path alias exists.
 */
export type LegacyRedirect = { source: string; destination: string };

export const LEGACY_REDIRECTS: readonly LegacyRedirect[] = [
  // Public pages.
  { source: "/login", destination: "/prijava" },
  { source: "/register", destination: "/registracija" },
  { source: "/forgot-password", destination: "/zaboravljena-lozinka" },
  { source: "/reset-password", destination: "/nova-lozinka" },
  { source: "/complete-setup", destination: "/podesavanje-firme" },

  // Buyer.
  {
    source: "/buyer/products/:productId",
    destination: "/kupac/proizvodi/:productId",
  },
  { source: "/buyer/cart", destination: "/kupac/korpa" },
  { source: "/buyer/checkout", destination: "/kupac/nova-porudzbina" },
  {
    source: "/buyer/orders/:orderId/confirmation",
    destination: "/kupac/porudzbine/:orderId/potvrda",
  },
  {
    source: "/buyer/orders/:orderId/payment",
    destination: "/kupac/porudzbine/:orderId/placanje",
  },
  { source: "/buyer/orders", destination: "/kupac/porudzbine" },
  { source: "/buyer/contracts", destination: "/kupac/ugovori" },
  { source: "/buyer/company", destination: "/kupac/firma" },
  // /buyer itself and any other old address: the area's own page or its 404, behind its guard.
  { source: "/buyer/:path*", destination: "/kupac/:path*" },

  // Supplier.
  {
    source: "/supplier/products/new",
    destination: "/dobavljac/proizvodi/novi",
  },
  {
    source: "/supplier/products/:productId/edit",
    destination: "/dobavljac/proizvodi/:productId/izmjena",
  },
  { source: "/supplier/products", destination: "/dobavljac/proizvodi" },
  { source: "/supplier/import", destination: "/dobavljac/uvoz" },
  { source: "/supplier/orders", destination: "/dobavljac/porudzbine" },
  { source: "/supplier/contracts", destination: "/dobavljac/ugovori" },
  { source: "/supplier/ledger", destination: "/dobavljac/finansije" },
  { source: "/supplier/company", destination: "/dobavljac/firma" },
  { source: "/supplier/:path*", destination: "/dobavljac/:path*" },

  // Admin: the area keeps its name, only the pages below it moved.
  { source: "/admin/suppliers/new", destination: "/admin/dobavljaci/novi" },
  { source: "/admin/suppliers", destination: "/admin/dobavljaci" },
  { source: "/admin/categories", destination: "/admin/kategorije" },
  {
    source: "/admin/commission/:supplierId",
    destination: "/admin/provizija/:supplierId",
  },
  { source: "/admin/commission", destination: "/admin/provizija" },
  { source: "/admin/orders", destination: "/admin/porudzbine" },
];
