/**
 * Where a user belongs after login or registration (D4-A3) — one pure function, so the rule is
 * tested once and every page uses the same answer.
 *
 *   buyer → /kupac · supplier → /dobavljac/porudzbine · platform → /admin
 *   logged in without an organization → /podesavanje-firme
 *   not logged in → /prijava
 *
 * An AREA (/kupac, /dobavljac, /admin) is what the route guards protect; its HOME is the page a user is sent to.
 * They differ for suppliers only: /dobavljac has no screen of its own (no dashboard in the MVP, D16-A2), so a
 * supplier starts on the sub-orders list — sent there directly, never through /dobavljac and a second redirect.
 *
 * The state always comes from resolveSession() on the server; the browser never decides the area.
 */
import type { OrgType } from "@/server/domain/actor";

export type Area = "/kupac" | "/dobavljac" | "/admin";
export type AreaHome = "/kupac" | "/dobavljac/porudzbine" | "/admin";
export type Destination = AreaHome | "/podesavanje-firme" | "/prijava";

/** The part of resolveSession()'s answer this decision needs. */
export type SessionSummary =
  | { kind: "anonymous" }
  | { kind: "no-organization" }
  | { kind: "actor"; actor: { orgType: OrgType } };

const AREA_BY_ORG_TYPE: Record<OrgType, Area> = {
  buyer: "/kupac",
  supplier: "/dobavljac",
  platform: "/admin",
};

const HOME_BY_AREA: Record<Area, AreaHome> = {
  "/kupac": "/kupac",
  "/dobavljac": "/dobavljac/porudzbine",
  "/admin": "/admin",
};

export function areaFor(orgType: OrgType): Area {
  return AREA_BY_ORG_TYPE[orgType];
}

/** The first page of an area: where a login, a registration or an organization switch ends. */
export function homeOf(area: Area): AreaHome {
  return HOME_BY_AREA[area];
}

export function destinationFor(state: SessionSummary): Destination {
  if (state.kind === "anonymous") return "/prijava";
  if (state.kind === "no-organization") return "/podesavanje-firme";
  return homeOf(areaFor(state.actor.orgType));
}
