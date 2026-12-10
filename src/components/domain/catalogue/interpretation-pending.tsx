"use client";

/**
 * "Tumačimo Vašu pretragu…" in the catalogue's summary line (stretch S4, D18-A1) — shown while the AI
 * interpretation of the search sentence is `pending`; the plain search is already on screen.
 *
 * The worker is another process, so the page re-reads itself every 2 s with `router.refresh()` (the pattern of
 * the CSV import and the payment return): visible tab only. The page then decides on the server — `ready`
 * redirects to the interpreted filters, `failed` to the plain URL — and this note is gone with it. The server
 * answers `failed` (TIMEOUT) for a request older than 120 s, so after 65 visible ticks there is nothing left to
 * wait for: the polling stops and the note is removed, with no message (the plain search is the fallback).
 *
 * In the summary line on purpose: nothing moves when it appears or goes away (DESIGN.md → Skeletons).
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

const POLL_MS = 2000;
const POLL_MAX_TICKS = 65;

export function InterpretationPending() {
  const t = useTranslations("catalogue.interpretation");
  const router = useRouter();
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    let ticks = 0;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      ticks += 1;
      if (ticks > POLL_MAX_TICKS) {
        window.clearInterval(timer);
        setGaveUp(true);
        return;
      }
      router.refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [router]);

  if (gaveUp) return null;
  return <p role="status">{t("pending")}</p>;
}
