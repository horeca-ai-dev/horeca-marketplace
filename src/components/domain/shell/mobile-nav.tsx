"use client";

/**
 * Navigation on small screens: a menu button in the header opens the same links in a sheet
 * (Radix Dialog: focus moves in, Tab stays inside, Esc closes, focus returns to the button).
 * Following a link closes the sheet.
 *
 * Under its title the sheet says who the user acts as — "Kupac · Hotel Primorje" — in full: in a narrow header
 * the organization badge is cut to a few letters, and this is where the name can be read (D20-A1, F18).
 */
import { useState } from "react";
import { Menu } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { type Area, AREAS } from "./nav";
import { NavList } from "./nav-list";

export function MobileNav({
  area,
  orgName,
  className,
}: {
  area: Area;
  /** The active organization's name; omitted for the platform, which shows its type only. */
  orgName?: string;
  className?: string;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          size="icon"
          aria-label={t("shell.openMenu")}
          className={className}
        >
          <Icon icon={Menu} />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" closeLabel={t("shell.closeMenu")}>
        {/* Room for the close button at the end, and for a company name that takes a second line. */}
        <SheetHeader className="py-1 pr-14">
          <SheetTitle>{t("shell.menuTitle")}</SheetTitle>
          <SheetDescription className="[overflow-wrap:anywhere]">
            {t(AREAS[area].orgTypeKey)}
            {orgName ? ` · ${orgName}` : null}
          </SheetDescription>
        </SheetHeader>
        <nav
          aria-label={t("shell.mainNavigation")}
          className="overflow-y-auto border-t border-border p-2"
        >
          <NavList
            area={area}
            layout="column"
            onNavigate={() => setOpen(false)}
          />
        </nav>
      </SheetContent>
    </Sheet>
  );
}
