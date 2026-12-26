import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { downloadResultsCsv } from "./lib/csv.js";
import { extractIdentifiersFromFile } from "./lib/document-import.js";
import { loadGoogleDriveTools, pickGoogleDriveFile } from "./lib/google-drive.js";
import { parseLines, type ParseResult } from "./lib/parser.js";
import {
  associateVerificationResults,
  verificationKey,
} from "./lib/verification-results.js";
import type {
  VerificationConfig,
  VerificationResult,
  VerificationStatus,
} from "./lib/filesure.js";
import "./App.css";

const MAX_INPUT_CHARACTERS = 250_000;
const PAGE_SIZE = 20;
const LARGE_BATCH_SIZE = 5;
const GOOGLE_API_KEY = import.meta.env.VITE_GOOGLE_API_KEY?.trim() ?? "";
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() ?? "";

type Mode = "format" | "record";
type Filter = "all" | "valid" | "invalid" | "warnings" | "duplicates";
type SortColumn =
  | "name"
  | "identifier"
  | "format"
  | "kind"
  | "listing"
  | "state"
  | "year"
  | "companyType"
  | "status";
type SortDirection = "asc" | "desc";
type ApplySuggestion = (row: ParseResult, correctedIdentifier: string) => void;

const EXAMPLE_INPUT = [
  "U74999HR2015FTC056386",
  "U74999HR2015FTC05638O",
  "AAB-8737",
  "L17110XX1973PLC019786",
  "L17110MH2099PLC019786",
  "L17110MH1973PLCO19786",
  "AAA-1234",
].join("\n");

const FILTER_LABELS: Record<Filter, string> = {
  all: "All",
  valid: "Valid",
  invalid: "Invalid",
  warnings: "Warnings",
  duplicates: "Duplicates",
};

const SORT_LABELS: Record<SortColumn, string> = {
  name: "Company name",
  identifier: "Identifier",
  format: "Validity",
  kind: "Entity",
  listing: "Listing status",
  state: "State",
  year: "Incorporation year",
  companyType: "Company type",
  status: "Provider status",
};

const SORT_OPTIONS: Record<
  SortColumn,
  Array<{ direction: SortDirection; label: string }>
> = {
  name: [
    { direction: "asc", label: "A to Z" },
    { direction: "desc", label: "Z to A" },
  ],
  identifier: [
    { direction: "asc", label: "Ascending" },
    { direction: "desc", label: "Descending" },
  ],
  format: [
    { direction: "asc", label: "Valid first" },
    { direction: "desc", label: "Invalid first" },
  ],
  kind: [
    { direction: "asc", label: "Company, LLP, then other" },
    { direction: "desc", label: "Other, LLP, then company" },
  ],
  listing: [
    { direction: "asc", label: "Listed first" },
    { direction: "desc", label: "Unlisted first" },
  ],
  state: [
    { direction: "asc", label: "A to Z" },
    { direction: "desc", label: "Z to A" },
  ],
  year: [
    { direction: "desc", label: "Newest first" },
    { direction: "asc", label: "Oldest first" },
  ],
  companyType: [
    { direction: "asc", label: "A to Z" },
    { direction: "desc", label: "Z to A" },
  ],
  status: [
    { direction: "asc", label: "A to Z" },
    { direction: "desc", label: "Z to A" },
  ],
};

const STATUS_LABELS: Record<VerificationStatus, string> = {
  found: "Record found",
  found_inactive: "Record found · other status",
  no_record: "No record returned",
  sandbox_only: "Not in test sandbox",
  unavailable: "Verification unavailable",
  invalid_input: "Not sent · invalid format",
};

function issueList(row: ParseResult): ParseResult["errors"] {
  return [...row.errors, ...row.warnings];
}

function providerYear(date: string | undefined): number | undefined {
  if (!date) return undefined;
  const year = date.match(/^((?:18|19|20|21)\d{2})(?:[-/]|$)/)
    ?? date.match(/(?:^|[-/])((?:18|19|20|21)\d{2})$/);
  return year ? Number(year[1]) : undefined;
}

function companyName(
  row: ParseResult,
  verification: VerificationResult | undefined,
): string {
  if (verification?.record?.name) return verification.record.name;
  if (!row.isValid || (row.kind !== "CIN" && row.kind !== "LLPIN")) {
    return "Name unavailable for this identifier";
  }
  if (!verification) return "Run FileSure check for name";
  switch (verification.status) {
    case "sandbox_only":
      return "Name unavailable in test sandbox";
    case "no_record":
      return "No FileSure name returned";
    case "unavailable":
      return "Name lookup unavailable";
    case "invalid_input":
      return "Not sent to FileSure";
    default:
      return "FileSure returned no name";
  }
}

function stateValue(
  row: ParseResult,
  verification: VerificationResult | undefined,
): string {
  if (row.fields.state && row.fields.state !== "Not encoded") {
    return row.fields.state;
  }
  return verification?.record?.registeredState
    ?? verification?.record?.rocState
    ?? "Not encoded";
}

function yearValue(
  row: ParseResult,
  verification: VerificationResult | undefined,
): number | undefined {
  return row.fields.yearOfIncorporation
    ?? providerYear(verification?.record?.incorporationDate);
}

function companyTypeValue(
  row: ParseResult,
  verification: VerificationResult | undefined,
): string {
  return row.fields.companyType
    ?? verification?.record?.companyClass
    ?? (row.kind === "LLPIN" ? "Not applicable (LLP)" : "Not returned");
}

function sortValue(
  row: ParseResult,
  verification: VerificationResult | undefined,
  column: SortColumn,
): string | number | undefined {
  switch (column) {
    case "name":
      return verification?.record?.name ?? "";
    case "identifier":
      return row.normalized;
    case "format":
      return row.isValid ? 0 : 1;
    case "kind":
      return row.kind;
    case "listing":
      return row.fields.listingStatus ?? (row.kind === "LLPIN" ? "Not applicable" : "");
    case "state": {
      const state = stateValue(row, verification);
      return state === "Not encoded" ? undefined : state;
    }
    case "year":
      return yearValue(row, verification);
    case "companyType":
      return companyTypeValue(row, verification);
    case "status":
      return verification?.record?.status ?? "";
  }
}

function compareValues(left: string | number, right: string | number): number {
  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }
  return String(left).localeCompare(String(right), "en", {
    numeric: true,
    sensitivity: "base",
  });
}

function SortableHeader({
  column,
  label,
  activeColumn,
  direction,
  onSort,
}: {
  column: SortColumn;
  label: string;
  activeColumn: SortColumn;
  direction: SortDirection;
  onSort: (column: SortColumn) => void;
}) {
  const active = activeColumn === column;
  const sortLabel =
    column === "name"
      ? direction === "asc" ? "A to Z" : "Z to A"
      : column === "year"
        ? direction === "asc" ? "Oldest first" : "Newest first"
        : direction === "asc" ? "Ascending" : "Descending";

  return (
    <th
      scope="col"
      aria-sort={active ? direction === "asc" ? "ascending" : "descending" : "none"}
    >
      <button
        className="sortable-heading"
        type="button"
        onClick={() => onSort(column)}
        title={`${label}: ${active ? sortLabel : "choose sort order"}`}
        aria-haspopup="dialog"
      >
        {label}
        <span aria-hidden="true">
          {active ? (direction === "asc" ? "↑" : "↓") : "↕"}
        </span>
      </button>
    </th>
  );
}

function CompanyHeader({
  activeColumn,
  direction,
  onSort,
}: {
  activeColumn: SortColumn;
  direction: SortDirection;
  onSort: (column: SortColumn) => void;
}) {
  return (
    <th
      className="sticky-company-column"
      scope="col"
      aria-sort={
        activeColumn === "name" || activeColumn === "identifier"
          ? direction === "asc" ? "ascending" : "descending"
          : "none"
      }
    >
      <div className="company-heading-controls">
        {(["name", "identifier"] as const).map((column) => {
          const active = activeColumn === column;
          const label = column === "name" ? "Company / LLP" : "ID";
          const sortLabel =
            column === "name"
              ? direction === "asc" ? "A to Z" : "Z to A"
              : direction === "asc" ? "Ascending" : "Descending";
          return (
            <button
              key={column}
              className="sortable-heading"
              type="button"
              onClick={() => onSort(column)}
              title={`${label}: ${active ? sortLabel : "choose sort order"}`}
              aria-label={`Sort by ${column === "name" ? "company or LLP name" : "identifier"}${active ? `, ${sortLabel}` : ""}`}
              aria-haspopup="dialog"
            >
              {label}
              <span aria-hidden="true">
                {active ? (direction === "asc" ? "↑" : "↓") : "↕"}
              </span>
            </button>
          );
        })}
      </div>
    </th>
  );
}

function SortDialog({
  column,
  direction,
  onColumnChange,
  onDirectionChange,
  onReset,
  onCancel,
  onApply,
}: {
  column: SortColumn;
  direction: SortDirection;
  onColumnChange: (column: SortColumn) => void;
  onDirectionChange: (direction: SortDirection) => void;
  onReset: () => void;
  onCancel: () => void;
  onApply: () => void;
}) {
  return (
    <div
      className="sort-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <section
        className="sort-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sort-dialog-heading"
      >
        <div className="sort-dialog-header">
          <div>
            <span className="step-label">SORT RESULTS</span>
            <h2 id="sort-dialog-heading">Sort by {SORT_LABELS[column]}</h2>
          </div>
          <button
            className="sort-close-button"
            type="button"
            onClick={onCancel}
            aria-label="Close sort options"
          >
            ×
          </button>
        </div>
        <label className="sort-column-label" htmlFor="sort-column">
          Sort column
        </label>
        <select
          id="sort-column"
          className="sort-column-select"
          value={column}
          onChange={(event) => onColumnChange(event.target.value as SortColumn)}
        >
          {(Object.keys(SORT_LABELS) as SortColumn[]).map((item) => (
            <option key={item} value={item}>{SORT_LABELS[item]}</option>
          ))}
        </select>
        <fieldset className="sort-options">
          <legend>Order</legend>
          {SORT_OPTIONS[column].map((option) => (
            <label
              className={`sort-option ${direction === option.direction ? "sort-option-active" : ""}`}
              key={option.direction}
            >
              <input
                type="radio"
                name="sort-direction"
                checked={direction === option.direction}
                onChange={() => onDirectionChange(option.direction)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </fieldset>
        <div className="sort-dialog-actions">
          <button
            className="text-button"
            type="button"
            onClick={onReset}
          >
            Reset
          </button>
          <div>
            <button
              className="button button-secondary"
              type="button"
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              className="button button-primary"
              type="button"
              onClick={onApply}
            >
              Apply
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

function CompanyIdentityCell({
  row,
  verification,
}: {
  row: ParseResult;
  verification: VerificationResult | undefined;
}) {
  return (
    <div className="company-identity">
      <strong>{companyName(row, verification)}</strong>
      <code className="identifier-value">{row.normalized}</code>
      <span>{row.kind === "UNKNOWN" || row.kind === "OTHER" ? "Identifier" : row.kind} · Line {row.lineNumber}</span>
    </div>
  );
}

function VerificationCell({
  result,
}: {
  result: VerificationResult | undefined;
}) {
  if (!result) return <span className="quiet-text">Not checked</span>;
  return (
    <div className="verification-cell">
      <span className={`verification-status verification-${result.status}`}>
        {STATUS_LABELS[result.status]}
      </span>
      <small>{result.message}</small>
      {result.status === "no_record" ||
      result.status === "sandbox_only" ||
      result.status === "unavailable" ? (
        <a
          className="mca-lookup-link"
          href="https://www.mca.gov.in/content/mca/global/en/mca/master-data/MDS.html"
          target="_blank"
          rel="noreferrer"
        >
          Check manually on MCA ↗
        </a>
      ) : null}
    </div>
  );
}

function DashboardRow({
  row,
  verification,
  onApplySuggestion,
}: {
  row: ParseResult;
  verification: VerificationResult | undefined;
  onApplySuggestion: ApplySuggestion;
}) {
  const incorporationYear = yearValue(row, verification);
  return (
    <tr>
      <td className="sticky-company-column">
        <CompanyIdentityCell row={row} verification={verification} />
      </td>
      <td>
        <div className="dashboard-validation">
          <span className={`format-status ${row.isValid ? "is-valid" : "is-invalid"}`}>
            {row.isValid ? "Valid format" : "Invalid format"}
          </span>
        </div>
      </td>
      <td>{row.kind === "CIN" ? "Company" : row.kind === "LLPIN" ? "LLP" : "—"}</td>
      <td>{row.fields.listingStatus ?? (row.kind === "LLPIN" ? "Not applicable" : "—")}</td>
      <td>
        {stateValue(row, verification)}
        {row.kind === "LLPIN" && verification?.record?.registeredState ? (
          <small className="data-source-note">Registered address · FileSure</small>
        ) : row.kind === "LLPIN" && verification?.record?.rocState ? (
          <small className="data-source-note">ROC jurisdiction · FileSure</small>
        ) : row.kind === "LLPIN" ? (
          <small className="data-source-note">Not in LLPIN</small>
        ) : null}
      </td>
      <td>{verification?.record?.registeredAddress ?? "—"}</td>
      <td>
        {incorporationYear ?? (row.kind === "LLPIN" ? "Not encoded" : "—")}
        {row.kind === "LLPIN" && incorporationYear ? (
          <small className="data-source-note">FileSure</small>
        ) : null}
      </td>
      <td>{companyTypeValue(row, verification)}</td>
      <td>{verification?.record?.status ?? "—"}</td>
      <td><VerificationCell result={verification} /></td>
      <td><IdentifierDetails row={row} onApplySuggestion={onApplySuggestion} /></td>
    </tr>
  );
}

function IdentifierDetails({
  row,
  onApplySuggestion,
}: {
  row: ParseResult;
  onApplySuggestion: ApplySuggestion;
}) {
  const issues = issueList(row);
  if (!issues.length) {
    return <span className="quiet-text">No format issues.</span>;
  }
  const corrections = row.errors.flatMap((item) =>
    item.correctedIdentifier ? [{ code: item.code, identifier: item.correctedIdentifier }] : [],
  );

  return (
    <div className="issue-panel">
      {corrections.length ? (
        <div className="visible-corrections" aria-label="Suggested identifier corrections">
          {corrections.map(({ code, identifier }) => (
            <div className="issue-correction" key={code}>
              <strong>Suggested fix</strong>
              <code>{identifier}</code>
              <button
                className="apply-fix-button"
                type="button"
                onClick={() => onApplySuggestion(row, identifier)}
              >
                Apply suggested fix
              </button>
            </div>
          ))}
        </div>
      ) : null}
      <details className="issue-details">
        <summary>
          Details <span>({issues.length})</span>
        </summary>
        <ul>
          {issues.map((item, index) => (
            <li key={`${item.code}-${index}`} className={`issue-${item.severity}`}>
              <strong>{item.severity === "error" ? "Error" : "Warning"}:</strong>{" "}
              {item.message}
              {item.positions?.length ? (
                <span className="issue-position">
                  {" "}Position{item.positions.length > 1 ? "s" : ""}{" "}
                  {item.positions.join(", ")}
                </span>
              ) : null}
              {item.suggestion ? (
                <span className="issue-suggestion"> {item.suggestion}</span>
              ) : null}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function VerificationSummary({
  result,
}: {
  result: VerificationResult | undefined;
}) {
  if (!result) return <span className="quiet-text">Not checked</span>;
  return (
    <div className="verification-summary">
      <span className={`verification-status verification-${result.status}`}>
        {STATUS_LABELS[result.status]}
      </span>
      {result.record?.name ? <strong>{result.record.name}</strong> : null}
      {result.record?.status ? <span>{result.record.status}</span> : null}
      {result.record?.incorporationDate ? (
        <span>Incorporated: {result.record.incorporationDate}</span>
      ) : null}
      {result.record?.companyClass ? (
        <span>Class: {result.record.companyClass}</span>
      ) : null}
      {result.record?.registeredState ? (
        <span>Registered state (FileSure): {result.record.registeredState}</span>
      ) : null}
      {result.record?.rocState ? (
        <span>ROC jurisdiction (FileSure): {result.record.rocState}</span>
      ) : null}
      {result.record?.registeredAddress ? (
        <span>Registered address (FileSure): {result.record.registeredAddress}</span>
      ) : null}
      {result.record?.providerUpdatedAt ? (
        <span>FileSure record updated: {result.record.providerUpdatedAt}</span>
      ) : null}
      <small>{result.message}</small>
      <small>Source: FileSure API</small>
      {result.status === "no_record" ||
      result.status === "sandbox_only" ||
      result.status === "unavailable" ? (
        <a
          className="mca-lookup-link"
          href="https://www.mca.gov.in/content/mca/global/en/mca/master-data/MDS.html"
          target="_blank"
          rel="noreferrer"
        >
          Check manually on MCA ↗
        </a>
      ) : null}
    </div>
  );
}

function RecordFacts({
  row,
  verification,
}: {
  row: ParseResult;
  verification: VerificationResult | undefined;
}) {
  const state = stateValue(row, verification);
  const year = yearValue(row, verification);
  const facts = [
    row.fields.listingStatus
      ?? (row.kind === "LLPIN" ? "Listing not applicable" : undefined),
    state !== "Not encoded"
      ? row.kind === "LLPIN"
        ? `State · ${state} (${verification?.record?.registeredState ? "registered address" : "ROC jurisdiction"}, FileSure)`
        : state
      : row.kind === "LLPIN" ? "State not encoded" : undefined,
    row.fields.rocOffice ? `ROC ${row.fields.rocOffice}` : undefined,
    year ? `Incorporated ${year}` : row.kind === "LLPIN" ? "Year not encoded" : undefined,
    companyTypeValue(row, verification),
  ].filter((value): value is string => Boolean(value));

  return (
    <div className="record-facts">
      <span className="kind-label">{row.kind === "UNKNOWN" ? "Unclassified" : row.kind}</span>
      {facts.length ? facts.map((fact) => <span key={fact}>{fact}</span>) : null}
      {row.duplicate ? <span className="duplicate-label">Duplicate</span> : null}
    </div>
  );
}

function ResultCard({
  row,
  verification,
  showRecordCheck,
  onApplySuggestion,
}: {
  row: ParseResult;
  verification: VerificationResult | undefined;
  showRecordCheck: boolean;
  onApplySuggestion: ApplySuggestion;
}) {
  return (
    <article className="result-card">
      <div className="result-card-top">
        <span className="line-number">Line {row.lineNumber}</span>
        <span className={`format-status ${row.isValid ? "is-valid" : "is-invalid"}`}>
          {row.isValid ? "Format valid" : "Format invalid"}
        </span>
      </div>
      <strong className="mobile-company-name">{companyName(row, verification)}</strong>
      <code className="identifier-value">{row.normalized}</code>
      <RecordFacts row={row} verification={verification} />
      <IdentifierDetails row={row} onApplySuggestion={onApplySuggestion} />
      {showRecordCheck ? (
        <div className="record-verification">
          <span className="field-label">FileSure record check</span>
          <VerificationSummary result={verification} />
        </div>
      ) : null}
    </article>
  );
}

function App() {
  const [input, setInput] = useState("");
  const [rows, setRows] = useState<ParseResult[]>([]);
  const [checked, setChecked] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [sortColumn, setSortColumn] = useState<SortColumn>("name");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [sortDialogOpen, setSortDialogOpen] = useState(false);
  const [draftSortColumn, setDraftSortColumn] = useState<SortColumn>("name");
  const [draftSortDirection, setDraftSortDirection] =
    useState<SortDirection>("asc");
  const [page, setPage] = useState(1);
  const [mode, setMode] = useState<Mode>("format");
  const [config, setConfig] = useState<VerificationConfig | null>(null);
  const [configError, setConfigError] = useState("");
  const [verificationError, setVerificationError] = useState("");
  const [verifications, setVerifications] = useState(
    () => new Map<string, VerificationResult>(),
  );
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [confirmLargeBatch, setConfirmLargeBatch] = useState(false);
  const [inputMessage, setInputMessage] = useState("");
  const [correctionMessage, setCorrectionMessage] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [importError, setImportError] = useState("");
  const [driveReady, setDriveReady] = useState(false);
  const [driveError, setDriveError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!GOOGLE_API_KEY || !GOOGLE_CLIENT_ID) return;
    let active = true;
    void loadGoogleDriveTools()
      .then(() => {
        if (active) setDriveReady(true);
      })
      .catch((error: unknown) => {
        if (active) {
          setDriveError(
            error instanceof Error
              ? error.message
              : "Google Drive tools could not be loaded.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (mode !== "record") return;
    let active = true;
    setConfig(null);
    setConfigError("");

    fetch("/api/verify")
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Configuration check failed (HTTP ${response.status}).`);
        }
        return (await response.json()) as VerificationConfig;
      })
      .then((value) => {
        if (active) setConfig(value);
      })
      .catch((error: unknown) => {
        if (active) {
          setConfigError(
            error instanceof Error
              ? error.message
              : "Could not check record-verification configuration.",
          );
        }
      });

    return () => {
      active = false;
    };
  }, [mode]);

  useEffect(() => {
    if (!sortDialogOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setSortDialogOpen(false);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [sortDialogOpen]);

  const filteredRows = useMemo(() => {
    switch (filter) {
      case "valid":
        return rows.filter((row) => row.isValid);
      case "invalid":
        return rows.filter((row) => !row.isValid);
      case "warnings":
        return rows.filter((row) => row.warnings.length > 0);
      case "duplicates":
        return rows.filter((row) => row.duplicate);
      default:
        return rows;
    }
  }, [filter, rows]);

  const sortedRows = useMemo(() => {
    const sorted = [...filteredRows];
    sorted.sort((left, right) => {
      const leftValue = sortValue(
        left,
        verifications.get(verificationKey(left)),
        sortColumn,
      );
      const rightValue = sortValue(
        right,
        verifications.get(verificationKey(right)),
        sortColumn,
      );
      const leftMissing = leftValue === undefined || leftValue === "";
      const rightMissing = rightValue === undefined || rightValue === "";
      if (leftMissing) {
        if (!rightMissing) return 1;
        return (left.lineNumber ?? 0) - (right.lineNumber ?? 0);
      }
      if (rightMissing) return -1;
      const comparison = compareValues(leftValue, rightValue);
      return sortDirection === "asc" ? comparison : -comparison;
    });
    return sorted;
  }, [filteredRows, sortColumn, sortDirection, verifications]);

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = sortedRows.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );
  const eligibleRows = useMemo(() => {
    const unique = new Map<string, ParseResult>();
    for (const row of visibleRows) {
      if (row.isValid && (row.kind === "CIN" || row.kind === "LLPIN")) {
        unique.set(verificationKey(row), row);
      }
    }
    return [...unique.values()];
  }, [visibleRows]);
  const verificationResults = eligibleRows.flatMap((row) => {
    const result = verifications.get(verificationKey(row));
    return result ? [result] : [];
  });
  const foundCount = verificationResults.filter(
    (result) => result.status === "found" || result.status === "found_inactive",
  ).length;
  const sandboxOnlyCount = verificationResults.filter(
    (result) => result.status === "sandbox_only",
  ).length;
  const noRecordCount = verificationResults.filter(
    (result) => result.status === "no_record",
  ).length;
  const unavailableCount = verificationResults.filter(
    (result) => result.status === "unavailable",
  ).length;
  const verificationSummary = verificationResults.length
    ? [
        `${verificationResults.length} of ${eligibleRows.length} checked`,
        foundCount ? `${foundCount} record${foundCount === 1 ? "" : "s"} found` : "",
        sandboxOnlyCount ? `${sandboxOnlyCount} outside the free sandbox` : "",
        noRecordCount ? `${noRecordCount} with no FileSure record` : "",
        unavailableCount ? `${unavailableCount} unavailable` : "",
      ].filter(Boolean).join(" · ")
    : "";
  const estimatedCost =
    config?.testKey || !config?.configured
      ? 0
      : eligibleRows.length * (config?.costPerRecordINR ?? 5);

  function handleInputChange(value: string) {
    setInput(value);
    setRows([]);
    setChecked(false);
    setPage(1);
    setVerifications(new Map());
    setVerificationError("");
    setInputMessage("");
    setCorrectionMessage("");
    setImportMessage("");
    setImportError("");
  }

  async function useImportedFile(file: File) {
    setImportBusy(true);
    setImportError("");
    setImportMessage("");
    try {
      const identifiers = await extractIdentifiersFromFile(file);
      handleInputChange(identifiers);
      setImportMessage(`Imported identifiers from ${file.name}. Check format to review them.`);
    } catch (error) {
      setImportError(
        error instanceof Error
          ? error.message
          : "The selected file could not be read.",
      );
    } finally {
      setImportBusy(false);
    }
  }

  function handleLocalFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void useImportedFile(file);
  }

  async function importFromGoogleDrive() {
    if (!GOOGLE_API_KEY || !GOOGLE_CLIENT_ID || !driveReady || importBusy) return;
    setImportBusy(true);
    setImportError("");
    setImportMessage("");
    try {
      const file = await pickGoogleDriveFile(GOOGLE_API_KEY, GOOGLE_CLIENT_ID);
      if (file) {
        const identifiers = await extractIdentifiersFromFile(file);
        handleInputChange(identifiers);
        setImportMessage(
          `Imported identifiers from Google Drive file ${file.name}. Check format to review them.`,
        );
      }
    } catch (error) {
      setImportError(
        error instanceof Error
          ? error.message
          : "The selected Google Drive file could not be imported.",
      );
    } finally {
      setImportBusy(false);
    }
  }

  function validateText(value: string) {
    if (!value.trim()) {
      setRows([]);
      setChecked(true);
      setInputMessage("Paste one or more identifiers to check.");
      return;
    }
    if (value.length > MAX_INPUT_CHARACTERS) {
      setInputMessage(
        `This input is over the ${MAX_INPUT_CHARACTERS.toLocaleString()}-character limit. Split it into smaller batches.`,
      );
      return;
    }

    setRows(parseLines(value, { currentYear: new Date().getFullYear() }));
    setChecked(true);
    setFilter("all");
    setPage(1);
    setInputMessage("");
    setVerifications(new Map());
    setVerificationError("");
  }

  function validateInput() {
    validateText(input);
  }

  function applySuggestedFix(row: ParseResult, correctedIdentifier: string) {
    const lineNumber = row.lineNumber;
    if (lineNumber === undefined || !Number.isInteger(lineNumber) || lineNumber < 1) {
      setCorrectionMessage("");
      setInputMessage(
        "This suggestion is no longer linked to an input line. Check the batch again before applying it.",
      );
      return;
    }
    const lines = input.split(/\r\n?|\n/);
    const lineIndex = lineNumber - 1;
    if (lineIndex >= lines.length) {
      setCorrectionMessage("");
      setInputMessage(
        "This suggestion is no longer linked to an input line. Check the batch again before applying it.",
      );
      return;
    }

    lines[lineIndex] = correctedIdentifier;
    const updatedInput = lines.join("\n");
    if (updatedInput.length > MAX_INPUT_CHARACTERS) {
      setCorrectionMessage("");
      setInputMessage(
        `This input is over the ${MAX_INPUT_CHARACTERS.toLocaleString()}-character limit. Split it into smaller batches.`,
      );
      return;
    }

    setInput(updatedInput);
    validateText(updatedInput);
    setCorrectionMessage(
      `Applied the suggested fix to line ${lineNumber}; the batch has been rechecked.`,
    );
  }

  function clearInput() {
    handleInputChange("");
    setFilter("all");
    setChecked(false);
  }

  function applyFilter(nextFilter: Filter) {
    setFilter(nextFilter);
    setPage(1);
  }

  function defaultSortDirection(column: SortColumn): SortDirection {
    return column === "year" ? "desc" : "asc";
  }

  function openSortDialog(column: SortColumn = sortColumn) {
    setDraftSortColumn(column);
    setDraftSortDirection(
      column === sortColumn ? sortDirection : defaultSortDirection(column),
    );
    setSortDialogOpen(true);
  }

  function changeDraftSortColumn(column: SortColumn) {
    setDraftSortColumn(column);
    setDraftSortDirection(defaultSortDirection(column));
  }

  function resetDraftSort() {
    setDraftSortColumn("name");
    setDraftSortDirection("asc");
  }

  function applyDraftSort() {
    setSortColumn(draftSortColumn);
    setSortDirection(draftSortDirection);
    setSortDialogOpen(false);
    setPage(1);
  }

  async function runRecordVerification() {
    setConfirmLargeBatch(false);
    setVerificationBusy(true);
    setVerificationError("");
    try {
      const response = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifiers: eligibleRows.map((row) => row.fields.llpin ?? row.normalized),
        }),
      });
      if (!response.ok) {
        const message = await response.text();
        throw new Error(`Verification request failed (HTTP ${response.status}). ${message}`);
      }
      const body: unknown = await response.json();
      const received = associateVerificationResults(eligibleRows, body);
      setVerifications((previous) => {
        const next = new Map(previous);
        for (const [key, result] of received) next.set(key, result);
        return next;
      });
    } catch (error) {
      setVerificationError(
        error instanceof Error
          ? error.message
          : "Record verification failed. Layer 1 format results are unchanged.",
      );
    } finally {
      setVerificationBusy(false);
    }
  }

  function requestRecordVerification() {
    if (!eligibleRows.length || verificationBusy) return;
    if (eligibleRows.length > LARGE_BATCH_SIZE) {
      setConfirmLargeBatch(true);
      return;
    }
    void runRecordVerification();
  }

  const validCount = rows.filter((row) => row.isValid).length;
  const warningCount = rows.filter((row) => row.warnings.length > 0).length;
  const duplicateCount = rows.filter((row) => row.duplicate).length;
  const invalidCount = rows.length - validCount;
  const inputLineCount = input ? input.split(/\r\n?|\n/).length : 0;
  const inputTooLong = input.length > MAX_INPUT_CHARACTERS;
  const sortDescription = sortColumn === "name"
    ? `Company name ${sortDirection === "asc" ? "A to Z" : "Z to A"}`
    : sortColumn === "identifier"
      ? `Identifier ${sortDirection === "asc" ? "ascending" : "descending"}`
      : sortColumn === "year"
        ? `${sortDirection === "asc" ? "Oldest" : "Newest"} incorporation first`
        : sortColumn === "format"
          ? `Format ${sortDirection === "asc" ? "valid" : "invalid"} first`
          : `${SORT_LABELS[sortColumn]} ${sortDirection === "asc" ? "ascending" : "descending"}`;

  return (
    <div className="app-shell">
      <header className="site-header">
        <a className="brand" href="#top" aria-label="CIN and LLPIN Checker home">
          <span className="brand-mark" aria-hidden="true">C</span>
          <span>Identifier checker</span>
        </a>
        <span className="prototype-label">Independent prototype</span>
      </header>

      <main id="top" className="page-content">
        <section className="intro">
          <p className="eyebrow">CIN &amp; LLPIN · BATCH CHECK</p>
          <h1>Check identifiers with confidence.</h1>
          <p className="intro-copy">
            Validate identifier formats locally, then optionally check
            FileSure-held master data. A valid format alone does not prove an
            entity exists or is active.
          </p>
        </section>

        <section className="input-panel" aria-labelledby="input-heading">
          <div className="section-heading">
            <div>
              <span className="step-label">01 · INPUT</span>
              <h2 id="input-heading">Paste or import identifiers</h2>
            </div>
            <div className="input-actions">
              <button
                className="button button-secondary"
                type="button"
                onClick={() => handleInputChange(EXAMPLE_INPUT)}
              >
                Load example
              </button>
              <button
                className="text-button"
                type="button"
                onClick={clearInput}
                disabled={!input}
              >
                Clear
              </button>
            </div>
          </div>

          <div className="document-import">
            <div className="document-import-actions">
              <button
                className="button button-secondary"
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={importBusy}
              >
                Upload a document
              </button>
              <input
                ref={fileInputRef}
                className="visually-hidden"
                type="file"
                accept=".xlsx,.xls,.csv,.tsv,.txt,.docx,.pdf"
                onChange={handleLocalFileChange}
                aria-label="Upload Excel, CSV, text, DOCX or PDF document"
              />
              <button
                className="button button-secondary"
                type="button"
                onClick={() => void importFromGoogleDrive()}
                disabled={
                  importBusy || !GOOGLE_API_KEY || !GOOGLE_CLIENT_ID || !driveReady
                }
                title={
                  !GOOGLE_API_KEY || !GOOGLE_CLIENT_ID
                    ? "Google Drive import needs API key and OAuth client ID setup; see README."
                    : driveError || undefined
                }
              >
                {importBusy
                  ? "Importing…"
                  : driveReady
                    ? "Choose from Google Drive"
                    : "Google Drive"}
              </button>
            </div>
            <p className="document-import-note">
              Excel, CSV/TSV, TXT, DOCX and text-based PDF (no OCR). Files are
              read in your browser and are not uploaded here.
            </p>
            {!GOOGLE_API_KEY || !GOOGLE_CLIENT_ID ? (
              <p className="document-import-note">
                Google Drive needs <code>VITE_GOOGLE_API_KEY</code> and
                <code> VITE_GOOGLE_CLIENT_ID</code> configured; see README.
              </p>
            ) : driveError ? (
              <p className="inline-error" role="alert">{driveError}</p>
            ) : null}
            {importMessage ? (
              <p className="document-import-success" role="status">{importMessage}</p>
            ) : null}
            {importError ? (
              <p className="inline-error" role="alert">{importError}</p>
            ) : null}
          </div>

          <label className="visually-hidden" htmlFor="identifier-input">
            Enter one CIN or LLPIN per line
          </label>
          <textarea
            id="identifier-input"
            value={input}
            onChange={(event) => handleInputChange(event.target.value)}
            placeholder={"U62099MR2026PTC476768\nAAA-1234"}
            spellCheck={false}
            aria-describedby="input-help input-count"
          />
          <div className="input-footer">
            <p id="input-help">
              One identifier per line. Blank lines are ignored; spaces, quotes
              and pasted punctuation are checked.
            </p>
            <span id="input-count" className={inputTooLong ? "count-error" : ""}>
              {input.length.toLocaleString()} characters · {inputLineCount.toLocaleString()} lines
            </span>
          </div>
          {inputMessage ? (
            <p className="inline-error" role="alert">{inputMessage}</p>
          ) : null}
          {correctionMessage ? (
            <p className="document-import-success" role="status">{correctionMessage}</p>
          ) : null}
          <div className="input-submit">
            <button
              className="button button-primary"
              type="button"
              onClick={validateInput}
              disabled={inputTooLong}
            >
              Check format
              <span aria-hidden="true">→</span>
            </button>
            <span>Layer 1 runs in your browser. No lookup is made.</span>
          </div>
        </section>

        <section className="mode-panel" aria-labelledby="mode-heading">
          <div className="section-heading mode-heading">
            <div>
              <span className="step-label">02 · VERIFICATION MODE</span>
              <h2 id="mode-heading">Choose what to check</h2>
            </div>
            <div className="mode-switch" role="group" aria-label="Verification mode">
              <button
                type="button"
                aria-pressed={mode === "format"}
                className={mode === "format" ? "mode-active" : ""}
                onClick={() => setMode("format")}
              >
                Format validation
              </button>
              <button
                type="button"
                aria-pressed={mode === "record"}
                className={mode === "record" ? "mode-active" : ""}
                onClick={() => setMode("record")}
              >
                FileSure record check
              </button>
            </div>
          </div>
          <div className="mode-explanation">
            {mode === "format" ? (
              <p>
                Free, local and available offline. CIN structure is decoded;
                LLPINs do not encode state, year or listing status.
              </p>
            ) : (
              <div className="record-mode-content">
                <p>
                  Optional lookup only happens when you click verify. FileSure
                  master data is periodically refreshed, not an instant MCA
                  refresh. Failed provider requests are not charged.
                </p>
                {config ? (
                  config.configured ? (
                    <p className="config-note">
                      {config.testKey
                        ? "Free test-key lookups only return full records for identifiers in FileSure's sandbox allowlist. “Not in test sandbox” does not mean the company or LLP does not exist. Invalid formats are not sent; verification covers this page only."
                        : `Live lookup rate: ₹${config.costPerRecordINR} per successful record (GST excluded).`}
                    </p>
                  ) : (
                    <p className="config-note">
                      {config.liveKeyDisabled
                        ? "Live keys are disabled on this public endpoint to prevent unapproved wallet charges. Configure a free test key."
                        : "Not configured. Set FILESURE_TEST_API_KEY to a FileSure test key in the server environment."}
                    </p>
                  )
                ) : (
                  <p
                    className={`config-note ${configError ? "" : "config-note-loading"}`}
                    role={configError ? "alert" : "status"}
                    aria-live={configError ? "assertive" : "polite"}
                  >
                    {!configError ? (
                      <span className="configuration-spinner" aria-hidden="true" />
                    ) : null}
                    {configError || "Checking server configuration…"}
                  </p>
                )}
                {verificationError ? (
                  <p className="inline-error" role="alert">{verificationError}</p>
                ) : null}
                {verificationSummary ? (
                  <p className="verification-outcome" role="status" aria-live="polite">
                    {verificationSummary}
                  </p>
                ) : null}
                {checked && rows.length ? (
                  <div className="record-action">
                    <span>
                      {eligibleRows.length} unique, format-valid identifier
                      {eligibleRows.length === 1 ? "" : "s"} on this page
                      {" · "}invalid formats skipped · duplicates checked once
                      {" · "}estimated cost{" "}
                      {estimatedCost === 0 ? "₹0" : `₹${estimatedCost.toFixed(2)}`}
                    </span>
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={requestRecordVerification}
                      disabled={
                        !config?.configured ||
                        !eligibleRows.length ||
                        verificationBusy
                      }
                    >
                      {verificationBusy ? "Checking…" : "Verify this page"}
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </section>

        {checked ? (
          <section className="results-section" aria-labelledby="results-heading">
            <div className="results-title-row">
              <div>
                <span className="step-label">03 · RESULTS</span>
                <h2 id="results-heading">Results dashboard</h2>
              </div>
              {rows.length ? (
                <button
                  className="button button-secondary export-button"
                  type="button"
                  onClick={() =>
                    downloadResultsCsv(
                      sortedRows,
                      verifications,
                    )
                  }
                  disabled={!filteredRows.length}
                >
                  Export filtered CSV <span>({filteredRows.length})</span>
                </button>
              ) : null}
            </div>

            {!rows.length ? (
              <div className="empty-state">
                <span className="empty-icon" aria-hidden="true">—</span>
                <h3>No identifiers to show</h3>
                <p>Paste one or more CINs or LLPINs above, then check the format.</p>
              </div>
            ) : (
              <>
                <div
                  className="summary-grid"
                  role="group"
                  aria-label="Filter table by validation summary"
                >
                  <button
                    className={`summary-card ${filter === "all" ? "summary-card-selected" : ""}`}
                    type="button"
                    aria-pressed={filter === "all"}
                    onClick={() => applyFilter("all")}
                  >
                    <span>Identifiers</span><strong>{rows.length}</strong>
                  </button>
                  <button
                    className={`summary-card summary-valid ${filter === "valid" ? "summary-card-selected" : ""}`}
                    type="button"
                    aria-pressed={filter === "valid"}
                    onClick={() => applyFilter("valid")}
                  >
                    <span>Format valid</span><strong>{validCount}</strong>
                  </button>
                  <button
                    className={`summary-card summary-invalid ${filter === "invalid" ? "summary-card-selected" : ""}`}
                    type="button"
                    aria-pressed={filter === "invalid"}
                    onClick={() => applyFilter("invalid")}
                  >
                    <span>Format invalid</span><strong>{invalidCount}</strong>
                  </button>
                  <button
                    className={`summary-card ${filter === "warnings" ? "summary-card-selected" : ""}`}
                    type="button"
                    aria-pressed={filter === "warnings"}
                    onClick={() => applyFilter("warnings")}
                  >
                    <span>With warnings</span><strong>{warningCount}</strong>
                  </button>
                  <button
                    className={`summary-card ${filter === "duplicates" ? "summary-card-selected" : ""}`}
                    type="button"
                    aria-pressed={filter === "duplicates"}
                    onClick={() => applyFilter("duplicates")}
                  >
                    <span>Duplicates</span><strong>{duplicateCount}</strong>
                  </button>
                </div>

                <div className="result-toolbar">
                  <div className="filter-list" role="group" aria-label="Filter results">
                    {(Object.keys(FILTER_LABELS) as Filter[]).map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={filter === item ? "filter-active" : ""}
                        aria-pressed={filter === item}
                        onClick={() => applyFilter(item)}
                      >
                        {FILTER_LABELS[item]}
                        {item === "all" ? ` (${rows.length})` : ""}
                      </button>
                    ))}
                  </div>
                  <button
                    className="mobile-sort-button button button-secondary"
                    type="button"
                    onClick={() => openSortDialog()}
                    aria-haspopup="dialog"
                  >
                    <span aria-hidden="true">↕</span>
                    Sort · {sortDescription}
                  </button>
                  <span className="result-count">
                    {filteredRows.length
                      ? `${(currentPage - 1) * PAGE_SIZE + 1}–${Math.min(currentPage * PAGE_SIZE, filteredRows.length)} of ${filteredRows.length}`
                      : "0 results"}
                  </span>
                </div>

                {filteredRows.length ? (
                  <>
                    <div className="table-scroll">
                      <table className="results-table">
                        <thead>
                          <tr>
                            <CompanyHeader
                              activeColumn={sortColumn}
                              direction={sortDirection}
                              onSort={openSortDialog}
                            />
                            <SortableHeader
                              column="format"
                              label="Validity"
                              activeColumn={sortColumn}
                              direction={sortDirection}
                              onSort={openSortDialog}
                            />
                            <SortableHeader
                              column="kind"
                              label="Entity"
                              activeColumn={sortColumn}
                              direction={sortDirection}
                              onSort={openSortDialog}
                            />
                            <SortableHeader
                              column="listing"
                              label="Listed / unlisted"
                              activeColumn={sortColumn}
                              direction={sortDirection}
                              onSort={openSortDialog}
                            />
                            <SortableHeader
                              column="state"
                              label="State"
                              activeColumn={sortColumn}
                              direction={sortDirection}
                              onSort={openSortDialog}
                            />
                            <th className="plain-header" scope="col">Registered address</th>
                            <SortableHeader
                              column="year"
                              label="Incorporated"
                              activeColumn={sortColumn}
                              direction={sortDirection}
                              onSort={openSortDialog}
                            />
                            <SortableHeader
                              column="companyType"
                              label="Company type"
                              activeColumn={sortColumn}
                              direction={sortDirection}
                              onSort={openSortDialog}
                            />
                            <SortableHeader
                              column="status"
                              label="Provider status"
                              activeColumn={sortColumn}
                              direction={sortDirection}
                              onSort={openSortDialog}
                            />
                            <th className="plain-header" scope="col">Record lookup</th>
                            <th className="plain-header" scope="col">Issues</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleRows.map((row) => (
                            <DashboardRow
                              key={`${row.lineNumber}-${row.normalized}`}
                              row={row}
                              verification={verifications.get(verificationKey(row))}
                              onApplySuggestion={applySuggestedFix}
                            />
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="mobile-results">
                      {visibleRows.map((row) => (
                        <ResultCard
                          key={`${row.lineNumber}-${row.normalized}`}
                          row={row}
                          verification={verifications.get(verificationKey(row))}
                          showRecordCheck={mode === "record"}
                          onApplySuggestion={applySuggestedFix}
                        />
                      ))}
                    </div>

                    {pageCount > 1 ? (
                      <nav className="pagination" aria-label="Result pages">
                        <button
                          className="button button-secondary"
                          type="button"
                          onClick={() => setPage((value) => Math.max(1, value - 1))}
                          disabled={currentPage === 1}
                        >
                          Previous
                        </button>
                        <span>Page {currentPage} of {pageCount}</span>
                        <button
                          className="button button-secondary"
                          type="button"
                          onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
                          disabled={currentPage === pageCount}
                        >
                          Next
                        </button>
                      </nav>
                    ) : null}
                  </>
                ) : (
                  <div className="empty-filter">
                    No results match the “{FILTER_LABELS[filter]}” filter.
                  </div>
                )}
              </>
            )}
          </section>
        ) : null}

        {sortDialogOpen ? (
          <SortDialog
            column={draftSortColumn}
            direction={draftSortDirection}
            onColumnChange={changeDraftSortColumn}
            onDirectionChange={setDraftSortDirection}
            onReset={resetDraftSort}
            onCancel={() => setSortDialogOpen(false)}
            onApply={applyDraftSort}
          />
        ) : null}

        {confirmLargeBatch ? (
          <div className="dialog-backdrop">
            <section
              className="confirmation-dialog"
              role="alertdialog"
              aria-labelledby="confirm-heading"
              aria-describedby="confirm-description"
            >
              <span className="step-label">CONFIRM RECORD LOOKUP</span>
              <h2 id="confirm-heading">Verify {eligibleRows.length} records?</h2>
              <p id="confirm-description">
                {config?.testKey
                  ? "These test-key sandbox lookups are free."
                  : `The estimated maximum is ₹${estimatedCost.toFixed(2)} for successful live calls, before GST. Failed calls are not billed.`}
                {" "}Only this page’s unique, format-valid identifiers will be sent.
              </p>
              <div className="dialog-actions">
                <button
                  className="button button-secondary"
                  type="button"
                  onClick={() => setConfirmLargeBatch(false)}
                >
                  Cancel
                </button>
                <button
                  className="button button-primary"
                  type="button"
                  onClick={() => void runRecordVerification()}
                >
                  Confirm and verify
                </button>
              </div>
            </section>
          </div>
        ) : null}

        <footer className="site-footer">
          <p>
            Independent assignment prototype; not the official FileSure website.
          </p>
          <p>
            Format validation is not proof of legal existence, active status or
            current MCA data. FileSure data may be incomplete or delayed; verify
            important decisions with authoritative sources.
          </p>
          <a href="https://api.filesure.in" target="_blank" rel="noreferrer">
            Record data provided by FileSure ↗
          </a>
        </footer>
      </main>
    </div>
  );
}

export default App;
