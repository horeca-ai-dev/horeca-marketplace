/**
 * Contract record → what the supplier's inbox may see (D9-A3). Only what the screen shows: the organizations'
 * ids stay on the server. The date is formatted here, on the server, so the browser never formats in its own
 * time zone.
 */
import { formatDate } from "@/lib/format";
import type { AgreementRecord } from "@/lib/schemas/agreement";

export type RequestRow = {
  id: string;
  buyerName: string;
  /** As the buyer wrote it; `null` = no note. */
  buyerNote: string | null;
  requestedDate: string;
};

export function toRequestRow(record: AgreementRecord): RequestRow {
  return {
    id: record.id,
    buyerName: record.buyerName,
    buyerNote: record.buyerNote,
    requestedDate: formatDate(new Date(record.requestedAt)),
  };
}
