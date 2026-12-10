"use client";

/**
 * The buyer's compare selection in the browser (stretch S2, S2-A1): up to four product ids, kept in the tab's
 * sessionStorage so it survives navigation and a reload and is gone when the tab closes.
 *
 * Why not the URL: the catalogue rewrites its own URL (search, filters, its cleanup redirects) and the product
 * page would have to carry the selection too. Why not a cookie: the server needs the selection only on the
 * compare page, and there it is in that page's own URL.
 *
 * Only ids are stored, and what is read back is untrusted (`parseStoredCompare`); the compare page shows only
 * what the server lets this organization see. Without sessionStorage (blocked site data) the selection lives in
 * memory until the page is reloaded.
 *
 * Every component reads it through `useCompareSelection()`; on the server and during hydration that is the
 * empty selection, so the markup the server sent is the one React expects.
 */
import { useSyncExternalStore } from "react";
import {
  COMPARE_STORAGE_KEY,
  normalizeCompareIds,
  parseStoredCompare,
  toggleCompare,
  type CompareToggle,
} from "@/lib/products/compare";

const EMPTY: string[] = [];

/** `null` until the storage has been read (the first read in the browser). */
let current: string[] | null = null;
const listeners = new Set<() => void>();

function tabStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function snapshot(): string[] {
  if (current === null) {
    let raw: string | null = null;
    try {
      raw = tabStorage()?.getItem(COMPARE_STORAGE_KEY) ?? null;
    } catch {
      // Unreadable storage is an empty selection.
    }
    current = parseStoredCompare(raw);
  }
  return current;
}

function write(ids: string[]) {
  current = ids;
  try {
    const storage = tabStorage();
    if (ids.length === 0) storage?.removeItem(COMPARE_STORAGE_KEY);
    else storage?.setItem(COMPARE_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // The selection still works in memory.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The selected product ids, in the order they were chosen. */
export function useCompareSelection(): string[] {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}

/** Ticks or unticks one product; `change: "full"` = not added, four are already selected. */
export function toggleCompareSelection(productId: string): CompareToggle {
  const result = toggleCompare(snapshot(), productId);
  if (result.change !== "full") write(result.selected);
  return result;
}

/** Replaces the selection (the compare page: what it shows is what is selected). */
export function setCompareSelection(ids: readonly string[]) {
  const next = normalizeCompareIds(ids);
  const now = snapshot();
  if (next.length === now.length && next.every((id, i) => id === now[i])) {
    return;
  }
  write(next);
}

export function clearCompareSelection() {
  setCompareSelection([]);
}
