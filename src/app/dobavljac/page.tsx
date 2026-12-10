/**
 * /dobavljac has no screen of its own: there is no supplier dashboard in the MVP (D16-A2; DESIGN.md → Screens). Logins
 * and organization switches go straight to the area's home (`homeOf`); this redirect only serves an old link or a
 * typed address. The layout's guard still decides who may be here at all.
 */
import { redirect } from "next/navigation";
import { homeOf } from "@/lib/auth/destination";
import { requireArea } from "@/server/auth/guard";

export default async function SupplierRoot() {
  await requireArea("/dobavljac");
  redirect(homeOf("/dobavljac"));
}
