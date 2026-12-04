/**
 * StepperTimeline (D12-A1; DESIGN.md → Components: "sub-order history (event, time, actor)") — what happened to one
 * sub-order, oldest first, exactly as `getSubOrder().history` gives it (`sub_order_events`).
 *
 * History only: it never draws steps that have not happened. A sub-order can be cancelled from two statuses, so a
 * row of future steps would promise something that may not come.
 *
 * Each step is text: the status it reached (the badge's own label; the first event is „Naručeno"), then when and
 * which SIDE did it (never a person of another company — the contract gives only the side; `system` = the worker),
 * and a cancellation's reason (a system code in words, a person's text as written). The dots and the 1 px line only
 * tie the steps together — nothing is said by colour alone, and no tone or green is used, so a step never looks like
 * a badge or a button. The latest step has the dark dot and `aria-current="step"`.
 *
 * Presentational; no "use client" (it is rendered on the server inside the side panel).
 */
import { useTranslations } from "next-intl";
import { formatDate, formatTime } from "@/lib/format";
import { systemCancelReasonOf } from "@/lib/orders/cancel-reason";
import type { SubOrderEvent } from "@/lib/schemas/order";
import { cn } from "@/lib/utils";

function Step({ event, last }: { event: SubOrderEvent; last: boolean }) {
  const t = useTranslations();
  const at = new Date(event.at);
  const code = systemCancelReasonOf(event.note);
  const note = code ? t(`subOrderCancelReason.${code}`) : event.note;
  return (
    <li
      data-slot="timeline-step"
      data-status={event.toStatus}
      aria-current={last ? "step" : undefined}
      className="flex gap-3"
    >
      <span
        aria-hidden="true"
        className="flex w-2 shrink-0 flex-col items-center pt-1.5"
      >
        <span
          className={cn(
            "size-2 rounded-full",
            last ? "bg-foreground" : "bg-input",
          )}
        />
        {last ? null : <span className="mt-1 w-px flex-1 bg-border" />}
      </span>
      <div className={cn("flex min-w-0 flex-col", !last && "pb-4")}>
        <span className="font-medium">
          {event.fromStatus === null
            ? t("subOrderTimeline.created")
            : t(`status.subOrder.${event.toStatus}`)}
        </span>
        <span className="text-xs text-muted-foreground">
          {t("subOrderTimeline.meta", {
            date: formatDate(at),
            time: formatTime(at),
            by: t(`subOrderTimeline.by.${event.by}`),
          })}
        </span>
        {note ? (
          <span className="mt-1 break-words whitespace-pre-line">
            {t("subOrderTimeline.reason", { reason: note })}
          </span>
        ) : null}
      </div>
    </li>
  );
}

export function StepperTimeline({
  events,
  label,
}: {
  /** Oldest first. */
  events: SubOrderEvent[];
  /** The list's accessible name. */
  label: string;
}) {
  return (
    <ol
      data-slot="stepper-timeline"
      aria-label={label}
      className="flex flex-col text-sm"
    >
      {events.map((event, index) => (
        <Step
          // Events are append-only and ordered: the position is the identity.
          key={index}
          event={event}
          last={index === events.length - 1}
        />
      ))}
    </ol>
  );
}
