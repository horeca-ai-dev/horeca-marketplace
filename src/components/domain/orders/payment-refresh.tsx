"use client";

/**
 * The refreshing part of the payment return page (D10-A3): while we wait for the gateway's signed callback, the
 * page re-reads itself every 2 s with `router.refresh()` — the same pattern as the CSV import and the product
 * images (the worker is another process and cannot tell the browser it is done). When the order turns `paid`, the
 * re-read page redirects to the order confirmation.
 *
 * Pauses in a hidden tab; after one minute it stops with a note and a button that starts it again.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

const POLL_MS = 2000;
/** 30 × 2 s: the callback normally arrives within seconds; its last retry is 35 s after the payment. */
const POLL_MAX_TICKS = 30;

export function PaymentRefresh() {
  const t = useTranslations("checkout.paymentReturn.confirming");
  const router = useRouter();
  const [slow, setSlow] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let ticks = 0;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      ticks += 1;
      if (ticks > POLL_MAX_TICKS) {
        window.clearInterval(timer);
        setSlow(true);
        return;
      }
      router.refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [round, router]);

  if (!slow) return null;
  return (
    <div role="status" className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">{t("slow")}</p>
      <Button
        type="button"
        onClick={() => {
          setSlow(false);
          setRound((n) => n + 1);
          router.refresh();
        }}
      >
        {t("refresh")}
      </Button>
    </div>
  );
}
