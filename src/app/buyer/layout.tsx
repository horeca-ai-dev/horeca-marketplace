import { CartButton } from "@/components/domain/cart/cart-button";
import { CartProvider } from "@/components/domain/cart/cart-context";
import { CatalogueNavigation } from "@/components/domain/catalogue/catalogue-navigation";
import { HeaderSearch } from "@/components/domain/catalogue/header-search";
import { AppShell } from "@/components/domain/shell/app-shell";
import { requireShell } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getCart } from "@/server/domain/cart";

/**
 * The buyer area's frame. CatalogueNavigation wraps the whole shell, not only the catalogue page: the
 * search box in the header and the grid in the page share one transition, so a search from the header
 * shows the grid's skeleton (DESIGN.md → Header search). On other buyer pages nothing reads it.
 *
 * The cart (D8-A1) is read here once and handed to CartProvider: the header count, the add buttons and
 * the cart drawer all draw from it, and every cart action replaces it with the server's answer. A layout
 * is not rendered again on navigation inside its area, so the provider — not this read — keeps it current.
 */
export default async function Layout({ children }: LayoutProps<"/buyer">) {
  const { actor, orgName, organizations } = await requireShell("/buyer");
  const cart = await withTx(actor, (tx) => getCart(tx, actor));
  return (
    <CatalogueNavigation>
      <CartProvider initial={cart}>
        <AppShell
          area="buyer"
          orgName={orgName}
          organizations={organizations}
          search={<HeaderSearch />}
          cart={<CartButton />}
        >
          {children}
        </AppShell>
      </CartProvider>
    </CatalogueNavigation>
  );
}
