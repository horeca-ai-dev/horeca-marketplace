/**
 * The navigation of the three areas, as data (DESIGN.md → Screens). One list feeds the sidebar /
 * header row and the mobile sheet, so they cannot drift apart.
 *
 * `labelKey` is a key of the message catalogue (type-checked). An area's `home` is where its users
 * start and where the logo leads (`homeOf`, src/lib/auth/destination.ts): the first entry for buyers
 * and the admin; for suppliers the sub-orders list — /dobavljac has no screen of its own (D16-A2).
 */
import {
  Building2,
  ClipboardList,
  FileText,
  FolderTree,
  Inbox,
  LayoutDashboard,
  LayoutGrid,
  type LucideIcon,
  Package,
  Percent,
  Send,
  Truck,
  Upload,
  Wallet,
} from "lucide-react";
import type { MessageKeys, Messages, NestedKeyOf } from "next-intl";
import { type Area as AreaPath, homeOf } from "@/lib/auth/destination";

export type Area = "buyer" | "supplier" | "admin";

/** Each area's address (D18-A2). The area KEYS above stay English: they name code and message keys, not addresses. */
export const AREA_ROOT: Record<Area, AreaPath> = {
  buyer: "/kupac",
  supplier: "/dobavljac",
  admin: "/admin",
};

type MessageKey = MessageKeys<Messages, NestedKeyOf<Messages>>;

export type NavEntry = {
  href: string;
  labelKey: Extract<MessageKey, `nav.${string}`>;
  icon: LucideIcon;
};

export const AREAS: Record<
  Area,
  {
    home: string;
    /** The organization type that works in this area — shown in the header as "who you act as". */
    orgTypeKey: Extract<MessageKey, `orgType.${string}`>;
    nav: readonly NavEntry[];
  }
> = {
  buyer: {
    home: homeOf(AREA_ROOT.buyer),
    orgTypeKey: "orgType.buyer",
    nav: [
      { href: "/kupac", labelKey: "nav.buyer.catalogue", icon: LayoutGrid },
      {
        href: "/kupac/porudzbine",
        labelKey: "nav.buyer.orders",
        icon: ClipboardList,
      },
      {
        href: "/kupac/ugovori",
        labelKey: "nav.buyer.contracts",
        icon: FileText,
      },
      // Requests for quote (stretch S5). A short label: the header row must not wrap at 1024 px (D19-A1).
      {
        href: "/kupac/zahtjevi",
        labelKey: "nav.buyer.rfqs",
        icon: Send,
      },
      {
        href: "/kupac/firma",
        labelKey: "nav.buyer.company",
        icon: Building2,
      },
    ],
  },
  supplier: {
    home: homeOf(AREA_ROOT.supplier),
    orgTypeKey: "orgType.supplier",
    nav: [
      {
        href: "/dobavljac/proizvodi",
        labelKey: "nav.supplier.products",
        icon: Package,
      },
      {
        href: "/dobavljac/uvoz",
        labelKey: "nav.supplier.import",
        icon: Upload,
      },
      {
        href: "/dobavljac/porudzbine",
        labelKey: "nav.supplier.orders",
        icon: ClipboardList,
      },
      {
        href: "/dobavljac/ugovori",
        labelKey: "nav.supplier.contracts",
        icon: FileText,
      },
      // The inbox of requests for quote (stretch S5).
      {
        href: "/dobavljac/zahtjevi",
        labelKey: "nav.supplier.rfqs",
        icon: Inbox,
      },
      {
        href: "/dobavljac/finansije",
        labelKey: "nav.supplier.ledger",
        icon: Wallet,
      },
      {
        href: "/dobavljac/firma",
        labelKey: "nav.supplier.company",
        icon: Building2,
      },
    ],
  },
  admin: {
    home: homeOf(AREA_ROOT.admin),
    orgTypeKey: "orgType.platform",
    nav: [
      { href: "/admin", labelKey: "nav.admin.overview", icon: LayoutDashboard },
      {
        href: "/admin/dobavljaci",
        labelKey: "nav.admin.suppliers",
        icon: Truck,
      },
      {
        href: "/admin/kategorije",
        labelKey: "nav.admin.categories",
        icon: FolderTree,
      },
      {
        href: "/admin/provizija",
        labelKey: "nav.admin.commission",
        icon: Percent,
      },
      {
        href: "/admin/porudzbine",
        labelKey: "nav.admin.orders",
        icon: ClipboardList,
      },
    ],
  },
};

/**
 * Is this entry the current page? The area's root (/kupac, /admin) matches only itself; every other
 * entry also matches the pages below it (/kupac/porudzbine/123 keeps "Porudžbine" active).
 */
export function isActive(area: Area, href: string, pathname: string): boolean {
  if (href === AREA_ROOT[area]) return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}
