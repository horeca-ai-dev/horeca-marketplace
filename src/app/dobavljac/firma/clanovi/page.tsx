/**
 * /dobavljac/firma/clanovi (S7-A1, ADR 020): the members of the actor's company and its invitations.
 *
 * Reads through the domain in one transaction (rule 4); the organization is the actor's, never from the URL. Every
 * member sees the list (matrix: member.list); who may invite and cancel comes from policy.can — the same table the
 * server enforces (member.invite: the owner). No accept page: the invited person sets a password on /nova-lozinka.
 */
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { MembersView } from "@/components/domain/members/members-view";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { COMPANY_PATH, toMemberRow } from "@/lib/members/member-row";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listMembers } from "@/server/domain/members";
import { can } from "@/server/domain/policy";
import { loadPage } from "@/server/http/load-page";

export default async function SupplierMembersPage() {
  const { actor } = await requireArea("/dobavljac");
  const canManage = can(actor, "member.invite", { orgId: actor.orgId });

  const result = await loadPage(() =>
    withTx(actor, (tx) => listMembers(tx, actor)),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;

  const t = await getTranslations("members");
  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        action={
          <Button asChild variant="secondary">
            <Link href={COMPANY_PATH.supplier}>{t("back")}</Link>
          </Button>
        }
      />
      <MembersView
        rows={result.data.map((member) => toMemberRow(member, canManage))}
        canManage={canManage}
        density="compact"
      />
    </>
  );
}
