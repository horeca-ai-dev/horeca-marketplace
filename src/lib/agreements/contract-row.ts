/**
 * Contract record → what a contract table row may carry to the browser (D9-A3 inbox, D12-A3 lists). Only what the
 * screens show: the organizations' ids stay on the server. Dates are formatted here, on the server, so the browser
 * never formats in its own time zone. The full notes go to the side panel and the decision dialog, which show them
 * in full; the table only cuts the buyer's note to one line.
 */
import { formatDate } from "@/lib/format";
import type {
  AgreementRecord,
  AgreementStatusValue,
} from "@/lib/schemas/agreement";

export type ContractRow = {
  id: string;
  buyerName: string;
  supplierName: string;
  status: AgreementStatusValue;
  /** As the buyer wrote it; `null` = no note. */
  buyerNote: string | null;
  /** Informational, as agreed on acceptance; `null` = not stated (or not decided). */
  paymentTermDays: number | null;
  /** DD.MM.YYYY. */
  requestedDate: string;
  /** DD.MM.YYYY; `null` = not ended. */
  endedDate: string | null;
};

export function toContractRow(record: AgreementRecord): ContractRow {
  return {
    id: record.id,
    buyerName: record.buyerName,
    supplierName: record.supplierName,
    status: record.status,
    buyerNote: record.buyerNote,
    paymentTermDays: record.paymentTermDays,
    requestedDate: formatDate(new Date(record.requestedAt)),
    endedDate: record.endedAt ? formatDate(new Date(record.endedAt)) : null,
  };
}
