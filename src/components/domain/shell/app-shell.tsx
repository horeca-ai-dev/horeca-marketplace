/**
 * The frame around every page of an area (/kupac, /dobavljac, /admin) — DESIGN.md → Layout.
 *
 *   header   wordmark · [buyer: navigation row · cart] · who you act as · account menu
 *            The buyer's search box (the `search` slot) is a second row of its own at every width
 *            (D19-A1: next to the navigation the row was too narrow at 1280 px and the links wrapped);
 *            at most 672 px wide from `md`. Both rows have a fixed height, so nothing moves, and the
 *            Tab order is the visual one: first row, then the box. The header is in the page flow
 *            (never pinned), so no page offsets anything for its height (DESIGN.md → Header search).
 *   sidebar  supplier and admin, from `lg`; the buyer has none (the catalogue's filter rail lives there)
 *   main     the page, max 1200 px
 *
 * Below `lg` the navigation moves into a sheet opened from the header — in every area. The buyer's row
 * never wraps or shrinks; the company name next to it is what gets cut. So that it is readable somewhere at
 * every width, the sheet states "type · company" under its title, and the buyer's wordmark is the short one
 * until `xl` (D20-A1, F18).
 *
 * A Server Component that reads nothing: no session, no database — the area layout passes the company
 * name and the user's organizations (for the organization switcher). Who may enter an area is decided by the layout's route guard (requireArea, D5-A2) and, for
 * every action, by the domain layer.
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { cn } from "@/lib/utils";
import type { MyOrganization } from "@/server/domain/my-organizations";
import { MobileNav } from "./mobile-nav";
import { type Area, AREAS } from "./nav";
import { NavList } from "./nav-list";
import { OrgSlot } from "./org-slot";
import { UserMenu } from "./user-menu";

export async function AppShell({
  area,
  orgName,
  organizations,
  search,
  cart,
  children,
}: {
  area: Area;
  /** The active organization's legal name (from resolveSession). */
  orgName: string;
  /** Every organization of the user (listMyOrganizations); two or more show the switcher. */
  organizations: MyOrganization[];
  /** Buyer only: the catalogue's search box, in a second row. Without it the header is one 56 px row. */
  search?: ReactNode;
  /** Buyer only: the cart link with its count (CartButton), before "who you act as". */
  cart?: ReactNode;
  children: ReactNode;
}) {
  const t = await getTranslations();
  const hasSidebar = area !== "buyer";
  const appName = t("app.name");

  const firstRow = (
    <>
      <MobileNav
        area={area}
        // The platform shows its type only, as in OrgSlot.
        orgName={area === "admin" ? undefined : orgName}
        className="lg:hidden"
      />
      <Link
        href={AREAS[area].home}
        aria-label={t("shell.home", { appName })}
        className="shrink-0 rounded-md text-base font-semibold text-foreground"
      >
        {/* The buyer's row also holds the navigation and the cart: the short name until `xl`, so the company
            name next to them is not cut to a few letters at 1024 px (D20-A1, F18). */}
        <span className={hasSidebar ? "md:hidden" : "xl:hidden"}>
          {t("app.shortName")}
        </span>
        <span className={hasSidebar ? "hidden md:inline" : "hidden xl:inline"}>
          {appName}
        </span>
      </Link>
      {hasSidebar ? null : (
        <nav
          aria-label={t("shell.mainNavigation")}
          className="ml-4 hidden shrink-0 lg:block"
        >
          <NavList area={area} layout="row" />
        </nav>
      )}
      <div className="ml-auto flex min-w-0 items-center gap-3">
        {cart}
        <OrgSlot area={area} orgName={orgName} organizations={organizations} />
        <UserMenu area={area} />
      </div>
    </>
  );

  return (
    <>
      <header className="border-b border-border bg-background">
        {/* Without a sidebar the header lines up with the centred page container below it. */}
        <div
          className={cn(
            "px-4 md:px-8",
            hasSidebar ? null : "mx-auto max-w-[1200px]",
          )}
        >
          <div className="flex h-14 items-center gap-3">{firstRow}</div>
          {search ? <div className="pb-3 md:max-w-2xl">{search}</div> : null}
        </div>
      </header>

      <div className="flex flex-1">
        {hasSidebar ? (
          <nav
            aria-label={t("shell.mainNavigation")}
            className="hidden w-60 shrink-0 border-r border-border bg-surface p-2 lg:block"
          >
            <NavList area={area} layout="column" />
          </nav>
        ) : null}
        <main id="main" className="min-w-0 flex-1">
          <div className="mx-auto w-full max-w-[1200px] px-4 pb-12 md:px-8">
            {children}
          </div>
        </main>
      </div>
    </>
  );
}
