import type { ParseResult } from "./parser.js";
import type { VerificationResult } from "./filesure.js";
import { verificationKey } from "./verification-results.js";

function csvCell(value: string | number | boolean | undefined): string {
  let text = value === undefined ? "" : String(value);
  if (/^[\u0000-\u0020\u00a0]*[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replaceAll('"', '""')}"`;
}

function issueText(issues: ParseResult["errors"]): string {
  return issues
    .map((item) => {
      const position = item.positions?.length
        ? ` (position${item.positions.length > 1 ? "s" : ""} ${item.positions.join(", ")})`
        : "";
      const suggestion = item.suggestion ? ` ${item.suggestion}` : "";
      return `${item.message}${position}${suggestion}`;
    })
    .join("; ");
}

export function createResultsCsv(
  rows: ParseResult[],
  verifications: Map<string, VerificationResult>,
): string {
  const headers = [
    "Input line",
    "Identifier",
    "Type",
    "Format status",
    "Duplicate",
    "Listing",
    "State or UT",
    "ROC office",
    "Incorporation year",
    "Company type",
    "Errors",
    "Warnings",
    "FileSure record status",
    "FileSure record name",
    "FileSure provider status",
    "FileSure incorporation date",
    "FileSure registered state",
    "FileSure ROC jurisdiction",
    "FileSure registered address",
    "FileSure company class",
    "FileSure provider updated at",
  ];
  const records = rows.map((row) => {
    const verification = verifications.get(verificationKey(row));
    return [
      row.lineNumber,
      row.normalized,
      row.kind,
      row.isValid ? "Format valid" : "Format invalid",
      row.duplicate,
      row.fields.listingStatus ?? row.fields.listing,
      row.fields.state,
      row.fields.rocOffice,
      row.fields.yearOfIncorporation ?? row.fields.year,
      row.fields.companyType,
      issueText(row.errors),
      issueText(row.warnings),
      verification?.status,
      verification?.record?.name,
      verification?.record?.status,
      verification?.record?.incorporationDate,
      verification?.record?.registeredState,
      verification?.record?.rocState,
      verification?.record?.registeredAddress,
      verification?.record?.companyClass,
      verification?.record?.providerUpdatedAt,
    ].map(csvCell);
  });
  return [headers.map(csvCell).join(","), ...records.map((record) => record.join(","))].join("\r\n");
}

export function downloadResultsCsv(
  rows: ParseResult[],
  verifications: Map<string, VerificationResult>,
): void {
  const csv = createResultsCsv(rows, verifications);
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "cin-llpin-check-results.csv";
  link.click();
  URL.revokeObjectURL(url);
}
