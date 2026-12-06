"use client";

/**
 * The refreshing part of the payment return page (D10-A3, D16-A1): while we wait — for the gateway's signed event
 * after an accepted card (`confirming`), or for a bank that has not answered yet (`processing`, the timeout card) —
 * the page re-reads itself every 2 s with `router.refresh()`; the same pattern as the CSV import and the product
 * images (the worker is another process and cannot tell the browser it is done). The re-read page then shows the
 * final result in the same place: paid → the order confirmation, declined → the reason and „Platite ponovo".
 *
 * Pauses in a hidden tab; after one minute it stops with a note and a button that starts it again. It draws nothing
 * until then and sits last on the page, so the note moves nothing.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

const POLL_MS = 2000;
/** 30 × 2 s: the event normally arrives within seconds (the timeout card: 10 s); its last retry is 35 s later. */
const POLL_MAX_TICKS = 30;

export function PaymentRefresh() {
  const t = useTranslations("checkout.paymentReturn.waiting");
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
