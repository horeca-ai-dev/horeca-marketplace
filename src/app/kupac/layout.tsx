import { CartButton } from "@/components/domain/cart/cart-button";
import { CartProvider } from "@/components/domain/cart/cart-context";
import { CatalogueNavigation } from "@/components/domain/catalogue/catalogue-navigation";
import { HeaderSearch } from "@/components/domain/catalogue/header-search";
import { CompareOwner } from "@/components/domain/compare/compare-owner";
import { AppShell } from "@/components/domain/shell/app-shell";
import { env } from "@/env";
import { requireShell } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getCart } from "@/server/domain/cart";

/**
 * The buyer area's frame. CatalogueNavigation wraps the whole shell, not only the catalogue page: the
 * search box in the header and the grid in the page share one transition, so a search from the header
 * shows the grid's skeleton (DESIGN.md → Header search). On other buyer pages nothing reads it.
 *
 * `aiSearch` (stretch S4, D18-A1): whether the search box may ask for an AI interpretation — read from the
 * environment here, on the server, because the browser has no env (rule 14).
 *
 * The cart (D8-A1) is read here once and handed to CartProvider: the header count, the add buttons and
 * the cart drawer all draw from it, and every cart action replaces it with the server's answer. A layout
 * is not rendered again on navigation inside its area, so the provider — not this read — keeps it current.
 *
 * CompareOwner (D19-A1) hands the organization's id to the compare store: the tab's stored selection is used
 * only for the organization it was made for.
 */
export default async function Layout({ children }: LayoutProps<"/kupac">) {
  const { actor, orgName, organizations } = await requireShell("/kupac");
  const cart = await withTx(actor, (tx) => getCart(tx, actor));
  return (
    <CatalogueNavigation>
      <CompareOwner organizationId={actor.orgId} />
      <CartProvider initial={cart}>
        <AppShell
          area="buyer"
          orgName={orgName}
          organizations={organizations}
          search={<HeaderSearch aiSearch={env.AI_ENABLED} />}
          cart={<CartButton />}
        >
          {children}
        </AppShell>
      </CartProvider>
    </CatalogueNavigation>
  );
}
