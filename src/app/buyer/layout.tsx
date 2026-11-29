import { CatalogueNavigation } from "@/components/domain/catalogue/catalogue-navigation";
import { HeaderSearch } from "@/components/domain/catalogue/header-search";
import { AppShell } from "@/components/domain/shell/app-shell";
import { requireShell } from "@/server/auth/guard";

/**
 * The buyer area's frame. CatalogueNavigation wraps the whole shell, not only the catalogue page: the
 * search box in the header and the grid in the page share one transition, so a search from the header
 * shows the grid's skeleton (DESIGN.md → Header search). On other buyer pages nothing reads it.
 */
export default async function Layout({ children }: LayoutProps<"/buyer">) {
  const { orgName, organizations } = await requireShell("/buyer");
  return (
    <CatalogueNavigation>
      <AppShell
        area="buyer"
        orgName={orgName}
        organizations={organizations}
        search={<HeaderSearch />}
      >
        {children}
      </AppShell>
    </CatalogueNavigation>
  );
}
