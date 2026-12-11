"use client";

/**
 * The members of the actor's company (S7-A1, ADR 020; matrix: member.list — every member; member.invite and
 * member.cancelInvitation — the owner only). One view for /kupac/firma/clanovi and /dobavljac/firma/clanovi.
 *
 * - A framed table in `listMembers`' own order (owners first, then by name): no sorting, no paging, no URL state.
 *   The state is a badge with a text; until when the set-password link is valid is a column of its own, so nothing
 *   is readable only on hover. Rows open nothing.
 * - The owner (`canManage`, decided by the page with policy.can) gets "Otkažite pozivnicu" on rows that are not
 *   accepted yet, behind a confirmation, and "Pozovite člana" under the table — under it, so the table does not
 *   move when the page replaces its skeleton. That button is secondary: the dialog's submit is the green one.
 * - A member sees the same table without buttons, and one sentence saying who can invite.
 */
import { useState } from "react";
import { useTranslations } from "next-intl";
import { dataTableColumns } from "@/components/domain/data-table/columns";
import {
  DataTable,
  RESPONSIVE,
  StackedLabel,
} from "@/components/domain/data-table/data-table";
import { EmptyState } from "@/components/domain/empty-state";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import type { MemberRow } from "@/lib/members/member-row";
import { CancelInvitationDialog } from "./cancel-invitation-dialog";
import { InviteMemberDialog } from "./invite-member-dialog";

export function MembersView({
  rows,
  canManage,
  density,
}: {
  rows: MemberRow[];
  /** May the viewer invite and cancel (the owner)? */
  canManage: boolean;
  /** 56 px rows for buyers, 40 px for suppliers (DESIGN.md → Tables). */
  density: "comfortable" | "compact";
}) {
  const t = useTranslations("members");
  const [inviting, setInviting] = useState(false);
  const [toCancel, setToCancel] = useState<MemberRow | null>(null);

  const col = dataTableColumns<MemberRow>();
  const columns = col.columns([
    col.accessor("name", {
      header: t("columns.name"),
      cell: ({ row }) =>
        row.original.isYou ? (
          <>
            {row.original.name}{" "}
            <span className="text-muted-foreground">{t("you")}</span>
          </>
        ) : (
          row.original.name
        ),
      meta: { mobile: "title" },
    }),
    col.accessor("email", {
      header: t("columns.email"),
      // Never hidden: rows open nothing, so a hidden column could not be read anywhere (D20-A1).
      cell: ({ getValue }) => <span className="break-all">{getValue()}</span>,
      meta: { mobile: "meta" },
    }),
    col.accessor("role", {
      header: t("columns.role"),
      cell: ({ getValue }) => t(`roles.${getValue()}`),
      meta: { mobile: "meta" },
    }),
    col.accessor("state", {
      header: t("columns.state"),
      cell: ({ getValue }) => (
        <StatusBadge entity="member" status={getValue()} />
      ),
      meta: { mobile: "meta" },
    }),
    col.accessor("linkExpires", {
      header: t("columns.link"),
      cell: ({ row }) => {
        const { state, linkExpires } = row.original;
        if (state === "active") {
          return (
            // Only in the table: a stacked row of an active member simply has no link line.
            <span className={RESPONSIVE.table}>
              <span aria-hidden="true">—</span>
              <span className="sr-only">{t("link.none")}</span>
            </span>
          );
        }
        if (state === "expired") {
          return linkExpires
            ? t("link.expiredOn", { date: linkExpires })
            : t("link.expired");
        }
        return (
          <>
            <StackedLabel>{t("columns.link")}</StackedLabel>
            {linkExpires}
          </>
        );
      },
      meta: { align: "end", mobile: "meta" },
    }),
  ]);

  const hasExpired = rows.some((row) => row.state === "expired");

  return (
    <div className="flex flex-col gap-4">
      <DataTable
        caption={t("caption")}
        columns={columns}
        data={rows}
        getRowId={(row) => row.userId}
        rowLabel={(row) => row.name}
        density={density}
        empty={<EmptyState message={t("empty")} />}
        rowAction={
          canManage
            ? (row) =>
                row.canCancel ? (
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={t("cancel.actionLabel", { name: row.name })}
                    onClick={() => setToCancel(row)}
                  >
                    {t("cancel.action")}
                  </Button>
                ) : null
            : undefined
        }
      />
      {canManage ? (
        <div className="flex flex-col items-start gap-2">
          <Button type="button" onClick={() => setInviting(true)}>
            {t("invite.open")}
          </Button>
          {hasExpired ? (
            <p className="max-w-[70ch] text-sm text-muted-foreground">
              {t("expiredHint")}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          {t("ownerOnly")}
        </p>
      )}
      {inviting ? (
        // Mounted only while open: every opening starts from an empty form, and closing drops the link.
        <InviteMemberDialog onClose={() => setInviting(false)} />
      ) : null}
      <CancelInvitationDialog
        member={toCancel}
        onClose={() => setToCancel(null)}
      />
    </div>
  );
}
