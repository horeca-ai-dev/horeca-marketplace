/**
 * Any /dobavljac/… address that is no screen. Without this route Next.js would answer with the ROOT not-found page —
 * outside the area's layout, so without its guard (an anonymous visitor would not be sent to the login) and
 * without the shell. Here the layout runs first, and notFound() shows the area's own not-found.tsx inside it.
 */
import { notFound } from "next/navigation";
import { requireArea } from "@/server/auth/guard";

export default async function UnknownPage() {
  // The guard first: an anonymous visitor goes to the login, whatever the address.
  await requireArea("/dobavljac");
  notFound();
}
