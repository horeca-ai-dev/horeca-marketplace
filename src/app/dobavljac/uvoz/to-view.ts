/**
 * Domain row → what the import screen may see (D8-B5). Never the row itself: the file key and the uploader's user id
 * stay on the server. Dates are formatted here, on the server, so the client never formats in its own time zone.
 */
import { formatDate, formatTime } from "@/lib/format";
import { REPORT_SHOWN, type ImportView } from "@/lib/csv-import/view";
import type { CsvImportRecord } from "@/server/domain/csv-imports";

export function toImportView(
  record: CsvImportRecord,
  categoryLabel: ReadonlyMap<string, string>,
): ImportView {
  return {
    id: record.id,
    filename: record.filename,
    category: categoryLabel.get(record.categoryId) ?? null,
    status: record.status,
    uploadedDate: formatDate(record.createdAt),
    uploadedTime: formatTime(record.createdAt),
    totalRows: record.totalRows,
    validRows: record.validRows,
    invalidRows: record.invalidRows,
    createdCount: record.createdCount,
    updatedCount: record.updatedCount,
    errorMessage: record.errorMessage,
    issues: record.report.slice(0, REPORT_SHOWN),
    issueCount: record.report.length,
  };
}
