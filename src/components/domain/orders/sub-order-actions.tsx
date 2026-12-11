"use client";

/**
 * The status buttons of one sub-order (D12-A1; matrix: subOrder.confirm / .ship / .deliver / .cancel) — in the
 * supplier's sub-order panel, and (cancel only) on each sub-order card of the buyer's and the admin's order panel.
 *
 * Which buttons exist is decided ONLY by the state machine (`subOrderButtonsOf` → `availableSubOrderTransitions`,
 * D12-B1); nothing here knows a status rule, and the server checks every click again. Renders nothing when the side
 * can do nothing.
 *
 *   confirm / ship / deliver  the next step — the machine gives at most one — is the view's one green button; one
 *                             click, no confirmation (decided 04.12: a supplier does this many times a day)
 *   a blocked step            (shipping an unpaid card sub-order) stays visible, disabled, with the reason as text
 *                             under the buttons (`aria-describedby`; never a tooltip)
 *   cancel                    a secondary button that opens the reason dialog; the red button is inside it
 *
 * After a change the page is read again (`router.refresh()` — the open panel is in the URL, so the panel and the list
 * both update); the buttons stay disabled until the new page is there. A stale page (409 / 404) shows the text in a
 * toast that stays and is read again too. Other failures are shown under the buttons. A ref, not only `disabled`,
 * stops a second request from a double click.
 *
 * A step removes its own button (the next step's button, or none, takes its place): when the buttons are enabled
 * again, focus goes to the step button that is there now, else to the sub-order's heading (`focusIfLost`, D20-A1).
 */
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  focusIfLost,
  subOrderHeading,
} from "@/components/domain/focus-targets";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import { loadPage } from "@/lib/auth/load-page";
import {
  mapTransitionActionError,
  subOrderButtonsOf,
  type TransitionErrorKey,
} from "@/lib/orders/sub-order-actions";
import type {
  SubOrderMachineState,
  SubOrderSide,
} from "@/lib/orders/sub-order-machine";
import type { SubOrderTransition } from "@/lib/schemas/order";
import { cn } from "@/lib/utils";
import { transitionSubOrderAction } from "@/server/actions/orders";
import { CancelSubOrderDialog } from "./cancel-sub-order-dialog";

type Step = Exclude<SubOrderTransition, "cancel">;

export function SubOrderActions({
  subOrderId,
  number,
  state,
  side,
  className,
}: {
  subOrderId: string;
  /** `ORD-2026-000123-1` — for the messages and the dialog's title. */
  number: string;
  /** `machineStateOf(subOrder)`. */
  state: SubOrderMachineState;
  /** Whose screen it is (= the actor's organization type; the page's area guarantees it). */
  side: SubOrderSide;
  className?: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const id = useId();
  const busy = useRef(false);
  const [running, setRunning] = useState<Step | null>(null);
  const [refreshing, startRefresh] = useTransition();
  const [message, setMessage] = useState<TransitionErrorKey | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);

  const locked = running !== null || refreshing;

  // After a step, once the buttons are enabled again — the page has been read again, or the step failed and
  // its button is back (a browser drops the focus of a button that gets disabled).
  useEffect(() => {
    if (locked || !refocus.current) return;
    refocus.current = false;
    focusIfLost(
      () =>
        container.current?.querySelector<HTMLElement>(
          "button[data-step]:not(:disabled)",
        ) ?? subOrderHeading(subOrderId),
    );
  }, [locked, subOrderId]);

  const buttons = subOrderButtonsOf(state, side);
  if (buttons.length === 0) return null;
  const blocked = buttons.find((button) => button.blockedBy !== null);
  const blockedId = `${id}-blocked`;
  const wording = side === "supplier" ? "supplier" : "part";

  const refresh = () => startRefresh(() => router.refresh());

  async function run(event: Step) {
    if (busy.current) return;
    busy.current = true;
    refocus.current = true;
    setRunning(event);
    setMessage(null);
    const result = await transitionSubOrderAction({ subOrderId, event }).catch(
      () => undefined,
    );
    // Read the page again after a change, and when it turned out to be stale.
    let reread = true;
    if (result?.data) {
      notify.success(t(`subOrderActions.${event}.done`, { number }));
    } else {
      const failure = mapTransitionActionError(result);
      if (failure.kind === "unauthenticated") {
        loadPage("/prijava");
        return;
      }
      reread = failure.stale;
      if (failure.stale) notify.error(t(failure.key));
      else setMessage(failure.key);
    }
    busy.current = false;
    setRunning(null);
    if (reread) refresh();
  }

  return (
    <div
      ref={container}
      data-slot="sub-order-actions"
      className={cn("flex flex-col gap-2", className)}
    >
      <div className="flex flex-wrap gap-2">
        {buttons.map(({ event, blockedBy }) =>
          event === "cancel" ? (
            <Button
              key={event}
              type="button"
              disabled={locked}
              aria-label={t("subOrderActions.cancel.buttonLabel", {
                label: t(`subOrderActions.cancel.button.${wording}`),
                number,
              })}
              onClick={() => {
                setMessage(null);
                setCancelling(true);
              }}
            >
              {t(`subOrderActions.cancel.button.${wording}`)}
            </Button>
          ) : (
            <Button
              key={event}
              type="button"
              variant="primary"
              data-step={event}
              disabled={locked || blockedBy !== null}
              aria-describedby={blockedBy !== null ? blockedId : undefined}
              onClick={() => void run(event)}
            >
              {running === event ? (
                <>
                  <span
                    aria-hidden="true"
                    className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                  />
                  {t(`subOrderActions.${event}.pending`)}
                </>
              ) : (
                t(`subOrderActions.${event}.button`)
              )}
            </Button>
          ),
        )}
      </div>
      {blocked?.blockedBy ? (
        <p id={blockedId} className="text-sm text-muted-foreground">
          {t(`errors.conflict.reason.${blocked.blockedBy}`)}
        </p>
      ) : null}
      {message ? (
        <p role="alert" className="text-sm text-negative-text">
          {t(message)}
        </p>
      ) : null}
      <CancelSubOrderDialog
        target={cancelling ? { subOrderId, number } : null}
        wording={wording}
        onClose={() => setCancelling(false)}
        onDone={refresh}
      />
    </div>
  );
}
