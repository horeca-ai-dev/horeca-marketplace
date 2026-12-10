"use client";

/**
 * On the compare page the URL is the truth: what the page shows becomes the stored selection (stretch S2,
 * S2-A1). So a product the server dropped (no longer visible) also leaves the selection, and a compare link
 * opened from somewhere else can be continued in the catalogue. Renders nothing.
 */
import { useEffect } from "react";
import { setCompareSelection } from "./compare-store";

export function CompareSync({ ids }: { ids: readonly string[] }) {
  const key = ids.join(",");
  useEffect(() => {
    setCompareSelection(key === "" ? [] : key.split(","));
  }, [key]);
  return null;
}
