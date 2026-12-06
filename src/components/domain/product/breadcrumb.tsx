/**
 * The product page's breadcrumb (D7-A2): "Katalog / Kuhinjska oprema / Rashladni uređaji / Frižideri".
 * Every step is a link into the catalogue narrowed to that category; the product itself is the H1 right
 * below, so it is not repeated here.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  CATALOGUE_HREF,
  catalogueCategoryHref,
} from "@/lib/products/catalogue-href";
import { TEXT_LINK_QUIET } from "@/components/domain/text-link";
import { cn } from "@/lib/utils";

const link = cn(TEXT_LINK_QUIET, "text-muted-foreground hover:text-foreground");

export function Breadcrumb({ path }: { path: { id: string; name: string }[] }) {
  const t = useTranslations("catalogue.product");
  return (
    <nav aria-label={t("breadcrumb")} className="pt-6 pb-4 text-sm">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <li>
          <Link href={CATALOGUE_HREF} className={link}>
            {t("catalogue")}
          </Link>
        </li>
        {path.map((category) => (
          <li key={category.id} className="flex items-center gap-x-2">
            <span aria-hidden="true" className="text-muted-foreground">
              /
            </span>
            <Link href={catalogueCategoryHref(category.id)} className={link}>
              {category.name}
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}
