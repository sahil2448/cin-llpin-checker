import type { ParseResult } from "./parser.js";
import type { VerificationResult, VerificationStatus } from "./filesure.js";

const VERIFICATION_STATUSES: VerificationStatus[] = [
  "found",
  "found_inactive",
  "no_record",
  "sandbox_only",
  "unavailable",
  "invalid_input",
];

export function normalizeVerificationIdentifier(identifier: string): string {
  return identifier
    .toUpperCase()
    .replace(/[ \t\r\n\-\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "");
}

export function verificationKey(row: ParseResult): string {
  return normalizeVerificationIdentifier(row.fields.llpin ?? row.normalized);
}

function isVerificationResult(value: unknown): value is VerificationResult {
  if (typeof value !== "object" || value === null) return false;
  if (
    !("identifier" in value) ||
    !("message" in value) ||
    !("status" in value)
  ) {
    return false;
  }
  const record = "record" in value ? value.record : undefined;
  return (
    typeof value.identifier === "string" &&
    typeof value.message === "string" &&
    typeof value.status === "string" &&
    VERIFICATION_STATUSES.some((status) => status === value.status) &&
    (record === undefined ||
      (typeof record === "object" && record !== null && !Array.isArray(record)))
  );
}

export function associateVerificationResults(
  rows: ParseResult[],
  value: unknown,
): Map<string, VerificationResult> {
  if (
    typeof value !== "object" ||
    value === null ||
    !("results" in value) ||
    !Array.isArray(value.results) ||
    !value.results.every(isVerificationResult)
  ) {
    throw new Error("FileSure returned an invalid verification response.");
  }

  if (value.results.length !== rows.length) {
    throw new Error(
      `FileSure returned ${value.results.length} results for ${rows.length} identifiers.`,
    );
  }

  const rowsByIdentifier = new Map(
    rows.map((row) => [
      normalizeVerificationIdentifier(row.fields.llpin ?? row.normalized),
      row,
    ]),
  );
  const associated = new Map<string, VerificationResult>();

  for (const result of value.results) {
    const row = rowsByIdentifier.get(
      normalizeVerificationIdentifier(result.identifier),
    );
    if (!row) {
      throw new Error(
        `FileSure returned a result for an identifier that was not requested (${result.identifier}).`,
      );
    }
    associated.set(verificationKey(row), result);
  }

  if (associated.size !== rows.length) {
    throw new Error("FileSure returned duplicate results for requested identifiers.");
  }

  return associated;
}
