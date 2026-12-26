/**
 * Pure CIN / LLPIN parser.
 *
 * Positions in errors are 1-based positions in the normalized identifier
 * (after trimming, quote/comma cleanup and removal of invisible format chars).
 * The parser does not query MCA and cannot establish legal existence/status.
 */

export type IdentifierKind = "CIN" | "LLPIN" | "OTHER" | "UNKNOWN";
export type Severity = "error" | "warning";

export interface ParseIssue {
  code: string;
  message: string;
  severity: Severity;
  /** Inclusive, 1-based character positions. Omitted for line-level issues. */
  positions?: number[];
  /** A suggested correction only; the parser never applies it. */
  suggestion?: string;
  /** A complete identifier the user can explicitly apply when the correction is unambiguous. */
  correctedIdentifier?: string;
}

export interface DecodedFields {
  kind: IdentifierKind;
  listingStatus?: "Listed" | "Unlisted";
  industryCode?: string;
  rocCode?: string;
  /** State/UT decoded from the ROC code, where available. */
  state?: string | "Not encoded";
  /** Specific ROC office, kept separate from the state/UT. */
  rocOffice?: string;
  /** Backwards-compatible alias for state; prefer `state` in new UI code. */
  stateOrRegistrar?: string;
  yearOfIncorporation?: number;
  companyTypeCode?: string;
  companyType?: string;
  registrationNumber?: string;
  llpin?: string;
  /** Explicitly unavailable from the identifier's format. */
  year?: "Not encoded";
  listing?: "Not applicable";
}

export interface ParseResult {
  input: string;
  normalized: string;
  kind: IdentifierKind;
  isValid: boolean;
  fields: DecodedFields;
  errors: ParseIssue[];
  warnings: ParseIssue[];
  /** True when this line repeats an earlier nonblank identifier. */
  duplicate: boolean;
  lineNumber?: number;
}

export interface ParseOptions {
  /** Inject the year to keep parsing pure and tests deterministic. */
  currentYear: number;
}

interface RocInfo {
  state: string;
  office?: string;
}

// Keep the state/UT separate from the Registrar of Companies office. This is
// especially important for the newer split offices (e.g. MR, ME, UW and WR).
const STATE_CODES: Record<string, RocInfo> = {
  AN: { state: "Andaman and Nicobar Islands" },
  AP: { state: "Andhra Pradesh" },
  AR: { state: "Arunachal Pradesh" },
  AS: { state: "Assam" },
  BR: { state: "Bihar" },
  CH: { state: "Chandigarh" },
  CT: { state: "Chhattisgarh" },
  DD: { state: "Daman and Diu" },
  DL: { state: "Delhi" },
  DN: { state: "Dadra and Nagar Haveli" },
  GA: { state: "Goa" },
  GJ: { state: "Gujarat" },
  HP: { state: "Himachal Pradesh" },
  HR: { state: "Haryana" },
  JH: { state: "Jharkhand" },
  JK: { state: "Jammu and Kashmir" },
  KA: { state: "Karnataka" },
  KL: { state: "Kerala" },
  LD: { state: "Lakshadweep" },
  LH: { state: "Ladakh" },
  MH: { state: "Maharashtra" },
  ML: { state: "Meghalaya" },
  MN: { state: "Manipur" },
  MP: { state: "Madhya Pradesh" },
  MR: { state: "Maharashtra", office: "Mumbai-II" },
  ME: { state: "Maharashtra", office: "Nagpur" },
  MZ: { state: "Mizoram" },
  NL: { state: "Nagaland" },
  OD: { state: "Odisha" },
  OR: { state: "Odisha" },
  PB: { state: "Punjab" },
  PN: { state: "Maharashtra", office: "Pune" },
  PY: { state: "Puducherry" },
  RJ: { state: "Rajasthan" },
  SK: { state: "Sikkim" },
  TG: { state: "Telangana" },
  TS: { state: "Telangana" },
  TN: { state: "Tamil Nadu" },
  TZ: { state: "Tamil Nadu", office: "Coimbatore" },
  TR: { state: "Tripura" },
  UP: { state: "Uttar Pradesh" },
  UR: { state: "Uttarakhand" },
  UT: { state: "Uttarakhand" },
  WB: { state: "West Bengal" },
  DC: { state: "Delhi", office: "Delhi-II" },
  UW: { state: "Uttar Pradesh", office: "Noida" },
  WR: { state: "West Bengal", office: "Kolkata-II" },
};

const COMPANY_TYPES: Record<string, string> = {
  PTC: "Private limited",
  PLC: "Public limited",
  OPC: "One Person Company",
  NPL: "Section 8 not-for-profit",
  FTC: "Subsidiary of a foreign company (private)",
  FLC: "Subsidiary of a foreign company (public; meaning disputed)",
  GOI: "Central government company",
  SGC: "State government company",
  GAP: "Guarantee / association company (public; wording disputed)",
  GAT: "Guarantee / association company (private; wording disputed)",
  ULL: "Unlimited liability company (public)",
  ULT: "Unlimited liability company (private)",
};

// The project brief supplies examples for these five new ROC codes.
const INVISIBLE_FORMAT_CHARS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const DASHES = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g;
const CIN_SEPARATORS = /[ \t\-\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g;

function describeSeparator(character: string): string {
  if (character === " ") return "space";
  if (character === "\t") return "tab";
  if (character === "\u2013") return "en dash (–)";
  if (character === "\u2014") return "em dash (—)";
  if (character === "\u2012") return "figure dash (‒)";
  if (character === "\u2011") return "non-breaking hyphen (‑)";
  if (character === "\u2212") return "minus sign (−)";
  if (character === "-") return "hyphen (-)";
  return `dash character (${character})`;
}

function normalizeLine(line: string): string {
  let value = line.replace(INVISIBLE_FORMAT_CHARS, "").trim();
  // Spreadsheet / CSV paste commonly leaves commas outside quoted values.
  value = value.replace(/,+\s*$/, "").trim();
  // Remove one matching pair of surrounding quotes after trailing commas.
  const quotePairs: Array<[string, string]> = [
    ['"', '"'],
    ["'", "'"],
    ["“", "”"],
    ["‘", "’"],
    ["„", "“"],
    ["＂", "＂"],
  ];
  const matchingQuotePair = quotePairs.find(
    ([opening, closing]) => value.startsWith(opening) && value.endsWith(closing),
  );
  if (value.length >= 2 && matchingQuotePair) {
    value = value.slice(1, -1).trim();
  }
  return value.toUpperCase();
}

function issue(
  code: string,
  message: string,
  positions?: number[],
  suggestion?: string,
  correctedIdentifier?: string,
): ParseIssue {
  return {
    code,
    message,
    severity: "error",
    positions,
    suggestion,
    correctedIdentifier,
  };
}

function looksLikeOtherIdentifier(value: string): ParseIssue | undefined {
  if (/^\d{8}$/.test(value)) {
    return issue("LIKELY_DIN", "This looks like a DIN, not a CIN or LLPIN.");
  }
  if (/^[A-Z]{5}\d{4}[A-Z]$/.test(value)) {
    return issue("LIKELY_PAN", "This looks like a PAN, not a CIN or LLPIN.");
  }
  if (/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(value)) {
    return issue("LIKELY_GSTIN", "This looks like a GSTIN, not a CIN or LLPIN.");
  }
  if (/^(FCRN|FLLPIN)/.test(value)) {
    return issue(
      "UNSUPPORTED_FOREIGN_ID",
      "This appears to be a foreign company / foreign LLP identifier; its format is not supported by this checker.",
    );
  }
  // The supplied research did not establish a complete FCRN grammar. This
  // intentionally uses cautious wording rather than claiming certainty.
  if (/^F\d{5,}$/.test(value)) {
    return issue(
      "POSSIBLE_FOREIGN_COMPANY_NUMBER",
      "This may be a foreign company registration number; that format is not supported by this checker.",
    );
  }
  return undefined;
}

function positionsOfNonDigits(value: string, startPosition: number): number[] {
  return Array.from(value).flatMap((character, index) =>
    /\d/.test(character) ? [] : [startPosition + index],
  );
}

function looksLikeCINMissingListingCharacter(value: string): boolean {
  // The first CIN character is the listing marker; if it is missing, the
  // remaining 20 characters still have a distinctive field-width pattern.
  return /^\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/.test(value);
}

function makeResult(
  input: string,
  normalized: string,
  kind: IdentifierKind,
  fields: DecodedFields,
  errors: ParseIssue[],
  warnings: ParseIssue[],
): ParseResult {
  // Keep the nested decoded kind aligned with the top-level result kind,
  // including OTHER identifiers that do not have decoded business fields.
  fields.kind = kind;
  return {
    input,
    normalized,
    kind,
    isValid: errors.length === 0,
    fields,
    errors,
    warnings,
    duplicate: false,
  };
}

/**
 * Parse exactly one line. Blank lines return kind UNKNOWN and are not errors;
 * parseLines() skips them while retaining original line numbers.
 */
export function parse(
  line: string,
  options: ParseOptions,
): ParseResult {
  const normalized = normalizeLine(line);
  const fields: DecodedFields = { kind: "UNKNOWN" };
  if (!normalized) {
    return makeResult(line, normalized, "UNKNOWN", fields, [], []);
  }

  // Detect multiple recognizable identifiers on one line before parsing.
  const candidates = normalized.match(
    /(?:[LU][A-Z0-9]{20}|[A-Z]{3}[-‐‑‒–—−]?\d{4}|\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9])/g,
  ) ?? [];
  if (candidates.length > 1) {
    return makeResult(
      line,
      normalized,
      "UNKNOWN",
      fields,
      [issue("MULTIPLE_IDENTIFIERS", "Put one per line.")],
      [],
    );
  }

  const otherIssue = looksLikeOtherIdentifier(normalized);
  if (otherIssue) {
    return makeResult(line, normalized, "OTHER", fields, [otherIssue], []);
  }

  // LLPIN: accept ASCII or common Unicode dash variants, or no dash.
  const llpinCompact = normalized.replace(DASHES, "-");
  const llpinMatch = llpinCompact.match(/^([A-Z]{3})-?(\d{4})$/);
  if (llpinMatch) {
    const standard = `${llpinMatch[1]}-${llpinMatch[2]}`;
    fields.kind = "LLPIN";
    fields.llpin = standard;
    fields.state = "Not encoded";
    fields.year = "Not encoded";
    fields.listing = "Not applicable";
    return makeResult(line, normalized, "LLPIN", fields, [], []);
  }

  // Give actionable feedback for common near-misses rather than returning a
  // generic unrecognized-format error.
  const spacedLlpin = normalized.match(/^([A-Z]{3})\s+(\d{4})$/);
  if (spacedLlpin) {
    fields.kind = "LLPIN";
    const standard = `${spacedLlpin[1]}-${spacedLlpin[2]}`;
    const firstSpace = [...normalized].findIndex((character) => /\s/.test(character)) + 1;
    return makeResult(
      line,
      normalized,
      "LLPIN",
      fields,
      [issue(
        "LLPIN_SEPARATOR",
        "Use a hyphen between the three-letter prefix and four digits; spaces are not accepted.",
        [firstSpace],
        `Use: ${standard}`,
        standard,
      )],
      [],
    );
  }

  const malformedLlpin = llpinCompact.match(/^([A-Z]{3})-?([A-Z0-9]{4})$/);
  if (malformedLlpin && !/^\d{4}$/.test(malformedLlpin[2])) {
    fields.kind = "LLPIN";
    const hasDash = llpinCompact[3] === "-";
    const digitsStartPosition = hasDash ? 5 : 4;
    const badPositions = positionsOfNonDigits(malformedLlpin[2], digitsStartPosition);
    const suggestedDigits = malformedLlpin[2].replace(/O/g, "0").replace(/I/g, "1");
    const suggestion = /^\d{4}$/.test(suggestedDigits)
      ? `Use: ${malformedLlpin[1]}-${suggestedDigits}`
      : undefined;
    const correctedIdentifier = suggestion
      ? `${malformedLlpin[1]}-${suggestedDigits}`
      : undefined;
    return makeResult(
      line,
      normalized,
      "LLPIN",
      fields,
      [issue(
        "LLPIN_DIGITS",
        "The last four LLPIN characters must be digits.",
        badPositions,
        suggestion,
        correctedIdentifier,
      )],
      [],
    );
  }

  // A foreign LLP identifier is acknowledged but deliberately not guessed.
  if (/^FLLPIN/.test(normalized)) {
    return makeResult(
      line,
      normalized,
      "OTHER",
      fields,
      [issue("UNSUPPORTED_FOREIGN_LLPIN", "Foreign LLPIN format is not supported.")],
      [],
    );
  }

  // CIN formatting errors: permit a compact diagnostic pass so field errors
  // can still be reported, but never mark a spaced/hyphenated CIN valid.
  const compactCin = normalized.replace(CIN_SEPARATORS, "");
  const hasInternalSeparators = compactCin !== normalized;
  const cinCandidate = hasInternalSeparators ? compactCin : normalized;

  if (
    cinCandidate.length === 21 ||
    /^[LU]/.test(cinCandidate) ||
    looksLikeCINMissingListingCharacter(cinCandidate)
  ) {
    fields.kind = "CIN";
    const errors: ParseIssue[] = [];
    const warnings: ParseIssue[] = [];

    if (hasInternalSeparators) {
      const chars = [...normalized];
      const separators = chars
        .map((character, index) => ({ character, position: index + 1 }))
        .filter(({ character }) => /[ \t\-\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/.test(character));
      const positions = separators.map(({ position }) => position);
      const separatorNames = [...new Set(separators.map(({ character }) => describeSeparator(character)))];
      const separatorDescription = separatorNames.join(", ");
      errors.push(
        issue(
          "INTERNAL_SEPARATORS",
          `CIN contains an internal ${separatorDescription}. A CIN must be 21 characters without separators.`,
          positions,
          `Use: ${cinCandidate}`,
          cinCandidate,
        ),
      );
    }

    if (cinCandidate.length !== 21) {
      errors.push(
        issue(
          "CIN_LENGTH",
          `CIN has ${cinCandidate.length} characters; exactly 21 are required.`,
          cinCandidate.length ? [1, cinCandidate.length] : undefined,
        ),
      );
      return makeResult(line, normalized, "CIN", fields, errors, warnings);
    }

    const cin = cinCandidate;
    const addFieldError = (code: string, message: string, start: number, end: number, suggestion?: string) =>
      errors.push(issue(code, message, Array.from({ length: end - start + 1 }, (_, i) => start + i), suggestion));
    const addNumericFieldError = (
      code: string,
      message: string,
      value: string,
      start: number,
      suggestion?: string,
      correctedIdentifier?: string,
    ) =>
      errors.push(
        issue(
          code,
          message,
          positionsOfNonDigits(value, start),
          suggestion,
          correctedIdentifier,
        ),
      );

    const correctedNumericField = (value: string): string | undefined => {
      const corrected = value.replace(/O/g, "0").replace(/I/g, "1");
      return corrected !== value && /^\d+$/.test(corrected)
        ? corrected
        : undefined;
    };

    if (cin[0] !== "L" && cin[0] !== "U") {
      addFieldError("LISTING_STATUS", "Position 1 must be L (listed) or U (unlisted).", 1, 1);
    } else {
      fields.listingStatus = cin[0] === "L" ? "Listed" : "Unlisted";
    }

    if (!/^\d{5}$/.test(cin.slice(1, 6))) {
      const industry = cin.slice(1, 6);
      const correctedIndustry = correctedNumericField(industry);
      addNumericFieldError(
        "INDUSTRY_CODE",
        "Positions 2–6 must contain five digits.",
        industry,
        2,
        correctedIndustry ? `Check whether this should be ${correctedIndustry}.` : undefined,
        correctedIndustry ? `${cin[0]}${correctedIndustry}${cin.slice(6)}` : undefined,
      );
    } else {
      fields.industryCode = cin.slice(1, 6);
    }

    const roc = cin.slice(6, 8);
    if (!STATE_CODES[roc]) {
      addFieldError("ROC_CODE", `Positions 7–8: "${roc}" is not a code we recognise.`, 7, 8);
    } else {
      fields.rocCode = roc;
      fields.state = STATE_CODES[roc].state;
      fields.stateOrRegistrar = STATE_CODES[roc].state;
      if (STATE_CODES[roc].office) fields.rocOffice = STATE_CODES[roc].office;
    }

    const yearText = cin.slice(8, 12);
    if (!/^\d{4}$/.test(yearText)) {
      const correctedYear = correctedNumericField(yearText);
      addNumericFieldError(
        "YEAR_FORMAT",
        "Positions 9–12 must contain a four-digit incorporation year.",
        yearText,
        9,
        correctedYear ? `Check whether this should be ${correctedYear}.` : undefined,
        correctedYear
          ? `${cin.slice(0, 8)}${correctedYear}${cin.slice(12)}`
          : undefined,
      );
    } else {
      const year = Number(yearText);
      if (year < 1850 || year > options.currentYear) {
        addFieldError(
          "YEAR_RANGE",
          `Incorporation year ${year} must be between 1850 and ${options.currentYear}.`,
          9,
          12,
        );
      } else {
        fields.yearOfIncorporation = year;
      }
    }

    const typeCode = cin.slice(12, 15);
    if (!COMPANY_TYPES[typeCode]) {
      addFieldError(
        "COMPANY_TYPE",
        `Positions 13–15: "${typeCode}" is not a code we recognise.`,
        13,
        15,
      );
    } else {
      fields.companyTypeCode = typeCode;
      fields.companyType = COMPANY_TYPES[typeCode];
    }

    const registration = cin.slice(15, 21);
    if (!/^\d{6}$/.test(registration)) {
      const correctedRegistration = correctedNumericField(registration);
      addNumericFieldError(
        "REGISTRATION_NUMBER",
        "Positions 16–21 must contain six digits.",
        registration,
        16,
        correctedRegistration
          ? `Check whether this should be ${correctedRegistration}.`
          : undefined,
        correctedRegistration
          ? `${cin.slice(0, 15)}${correctedRegistration}`
          : undefined,
      );
    } else if (registration === "000000") {
      addFieldError(
        "ZERO_REGISTRATION_NUMBER",
        "Positions 16–21 cannot be 000000.",
        16,
        21,
      );
    } else {
      fields.registrationNumber = registration;
    }

    if (fields.listingStatus === "Listed" && (typeCode === "PTC" || typeCode === "OPC")) {
      warnings.push({
        code: "UNUSUAL_LISTING_COMBINATION",
        message: "L combined with PTC or OPC is unusual; please verify the identifier.",
        severity: "warning",
        positions: [1, 13, 14, 15],
      });
    }

    return makeResult(line, normalized, "CIN", fields, errors, warnings);
  }

  // Likely a malformed CIN if it begins with L/U or resembles a CIN after
  // separators are removed; otherwise do not invent a classification.
  return makeResult(
    line,
    normalized,
    "UNKNOWN",
    fields,
    [issue("UNRECOGNIZED_FORMAT", "Not a recognized CIN or LLPIN format.")],
    [],
  );
}

/**
 * Batch helper for the brief's list input: skips blank lines, retains original
 * 1-based line numbers, and marks repeated normalized identifiers.
 */
export function parseLines(
  text: string,
  options: ParseOptions,
): ParseResult[] {
  const seen = new Set<string>();
  const results: ParseResult[] = [];

  text.split(/\r\n?|\n/).forEach((line, index) => {
    const result = parse(line, options);
    if (!result.normalized) return;
    result.lineNumber = index + 1;

    const duplicateKey =
      result.kind === "LLPIN"
        ? result.fields.llpin
        : result.kind === "CIN"
          ? result.normalized.replace(CIN_SEPARATORS, "")
          : result.normalized;

    if (duplicateKey) {
      result.duplicate = seen.has(duplicateKey);
      seen.add(duplicateKey);
    }
    results.push(result);
  });

  return results;
}
