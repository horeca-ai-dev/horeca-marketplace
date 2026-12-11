"use client";

/**
 * The buyer's compare selection in the browser (stretch S2, S2-A1): up to four product ids, kept in the tab's
 * sessionStorage so it survives navigation and a reload and is gone when the tab closes.
 *
 * Why not the URL: the catalogue rewrites its own URL (search, filters, its cleanup redirects) and the product
 * page would have to carry the selection too. Why not a cookie: the server needs the selection only on the
 * compare page, and there it is in that page's own URL.
 *
 * The selection belongs to ONE organization (D19-A1): it is stored with the id of the organization acted for,
 * which the buyer layout hands over through `CompareOwner` → `bindCompareOwner`. Until that has happened
 * nothing is read from the storage, and what was stored for another organization is removed
 * (`readStoredCompare`) — so after an organization switch or another sign-in in the same tab the next one
 * starts empty. Sign-out removes it too (`forgetCompareSelection`).
 *
 * Only ids are stored, and what is read back is untrusted; the compare page shows only what the server lets
 * this organization see. Without sessionStorage (blocked site data) or without an owner (/dev/style) the
 * selection lives in memory until the page is reloaded.
 *
 * Every component reads it through `useCompareSelection()`; on the server and during hydration that is the
 * empty selection, so the markup the server sent is the one React expects.
 */
import { useSyncExternalStore } from "react";
import {
  type CompareStorage,
  type CompareToggle,
  clearStoredCompare,
  normalizeCompareIds,
  readStoredCompare,
  toggleCompare,
  writeStoredCompare,
} from "@/lib/products/compare";

const EMPTY: string[] = [];

/** The organization the selection belongs to; `null` until the buyer layout has said (`bindCompareOwner`). */
let owner: string | null = null;
/** `null` until the storage has been read for `owner`. */
let current: string[] | null = null;
const listeners = new Set<() => void>();

function tabStorage(): CompareStorage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function snapshot(): string[] {
  if (current === null) {
    if (owner === null) return EMPTY;
    current = readStoredCompare(tabStorage(), owner);
  }
  return current;
}

function emit() {
  for (const listener of listeners) listener();
}

function write(ids: string[]) {
  current = ids;
  if (owner !== null) writeStoredCompare(tabStorage(), owner, ids);
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Says whose selection this tab holds; another organization than before starts from its own stored one. */
export function bindCompareOwner(organizationId: string) {
  if (owner === organizationId) return;
  owner = organizationId;
  current = null;
  emit();
}

/** Sign-out: nothing of the selection stays, in memory or in the storage, whoever it belonged to. */
export function forgetCompareSelection() {
  current = EMPTY;
  clearStoredCompare(tabStorage());
  emit();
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
