/**
 * The frame around every page of an area (/kupac, /dobavljac, /admin) — DESIGN.md → Layout.
 *
 *   header   wordmark · [buyer: navigation row · search box · cart] · who you act as · account menu
 *            The buyer's search box (the `search` slot) is in the first row from `xl` and a full-width
 *            second row below it — the header is then taller than 56 px. It is in the page flow (never
 *            pinned), so no page offsets anything for its height (DESIGN.md → Header search).
 *   sidebar  supplier and admin, from `lg`; the buyer has none (the catalogue's filter rail lives there)
 *   main     the page, max 1200 px
 *
 * Below `md` (buyer) / `lg` (supplier, admin) the navigation moves into a sheet opened from the header.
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
  /** Buyer only: the catalogue's search box. Without it the header is exactly one 56 px row. */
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
        className={hasSidebar ? "lg:hidden" : "md:hidden"}
      />
      <Link
        href={AREAS[area].home}
        aria-label={t("shell.home", { appName })}
        className="shrink-0 rounded-md text-base font-semibold text-foreground"
      >
        <span className="md:hidden">{t("app.shortName")}</span>
        <span className="hidden md:inline">{appName}</span>
      </Link>
      {hasSidebar ? null : (
        <nav
          aria-label={t("shell.mainNavigation")}
          className="ml-4 hidden md:block"
        >
          <NavList area={area} layout="row" />
        </nav>
      )}
      <div
        className={cn(
          "ml-auto flex min-w-0 items-center gap-3",
          search ? "xl:order-last" : null,
        )}
      >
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
            search
              ? "px-4 md:px-8 xl:flex xl:h-14 xl:items-center xl:gap-3"
              : "flex h-14 items-center gap-3 px-4 md:px-8",
            hasSidebar ? null : "mx-auto max-w-[1200px]",
          )}
        >
          {search ? (
            // The first row; from `xl` it dissolves into the header's own row and the box joins it.
            <div className="flex h-14 items-center gap-3 xl:contents">
              {firstRow}
            </div>
          ) : (
            firstRow
          )}
          {search ? (
            <div className="pb-3 xl:ml-4 xl:max-w-md xl:min-w-56 xl:flex-1 xl:pb-0">
              {search}
            </div>
          ) : null}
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
