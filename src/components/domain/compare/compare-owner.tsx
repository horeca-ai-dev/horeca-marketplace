"use client";

/**
 * Tells the compare store which organization the buyer acts for (D19-A1; compare-store.ts): the stored
 * selection is read only for that organization, and one left by another is removed. Rendered once, by the
 * buyer layout, with the id from the session. Renders nothing.
 */
import { useEffect } from "react";
import { bindCompareOwner } from "./compare-store";

export function CompareOwner({ organizationId }: { organizationId: string }) {
  useEffect(() => {
    bindCompareOwner(organizationId);
  }, [organizationId]);
  return null;
}
