/**
 * Where a user belongs after login or registration (D4-A3) — one pure function, so the rule is
 * tested once and every page uses the same answer.
 *
 *   buyer → /buyer · supplier → /supplier/orders · platform → /admin
 *   logged in without an organization → /complete-setup
 *   not logged in → /login
 *
 * An AREA (/buyer, /supplier, /admin) is what the route guards protect; its HOME is the page a user is sent to.
 * They differ for suppliers only: /supplier has no screen of its own (no dashboard in the MVP, D16-A2), so a
 * supplier starts on the sub-orders list — sent there directly, never through /supplier and a second redirect.
 *
 * The state always comes from resolveSession() on the server; the browser never decides the area.
 */
import type { OrgType } from "@/server/domain/actor";

export type Area = "/buyer" | "/supplier" | "/admin";
export type AreaHome = "/buyer" | "/supplier/orders" | "/admin";
export type Destination = AreaHome | "/complete-setup" | "/login";

/** The part of resolveSession()'s answer this decision needs. */
export type SessionSummary =
  | { kind: "anonymous" }
  | { kind: "no-organization" }
  | { kind: "actor"; actor: { orgType: OrgType } };

const AREA_BY_ORG_TYPE: Record<OrgType, Area> = {
  buyer: "/buyer",
  supplier: "/supplier",
  platform: "/admin",
};

const HOME_BY_AREA: Record<Area, AreaHome> = {
  "/buyer": "/buyer",
  "/supplier": "/supplier/orders",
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
  if (state.kind === "anonymous") return "/login";
  if (state.kind === "no-organization") return "/complete-setup";
  return homeOf(areaFor(state.actor.orgType));
}
