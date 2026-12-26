import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parse, parseLines } from "../src/lib/parser.js";

const opts = { currentYear: 2026 };

test("parses the supplied listed public CIN example", () => {
  const r = parse("L17110MH1973PLC019786", opts);
  assert.equal(r.kind, "CIN");
  assert.equal(r.isValid, true);
  assert.equal(r.fields.listingStatus, "Listed");
  assert.equal(r.fields.stateOrRegistrar, "Maharashtra");
  assert.equal(r.fields.yearOfIncorporation, 1973);
  assert.equal(r.fields.companyType, "Public limited");
});

test("accepts lowercase CIN", () => {
  assert.equal(parse("u62013mh2023ptc411571", opts).isValid, true);
});

test("recognizes all five FileSure-checked 2026 ROC examples", () => {
  const examples = [
    "U62099DC2026PTC471346",
    "U62099UW2026PTC256490",
    "U62099MR2026PTC476768",
    "U62099ME2026PTC475036",
    "U62099WR2026PTC294045",
  ];
  for (const value of examples) {
    const r = parse(value, opts);
    assert.equal(r.isValid, true, `${value}: ${r.errors.map(e => e.message).join("; ")}`);
  }
});

test("separates state from the ROC office for split-office codes", () => {
  const mumbai = parse("U62099MR2026PTC476768", opts);
  assert.equal(mumbai.fields.state, "Maharashtra");
  assert.equal(mumbai.fields.stateOrRegistrar, "Maharashtra");
  assert.equal(mumbai.fields.rocOffice, "Mumbai-II");

  const noida = parse("U62099UW2026PTC256490", opts);
  assert.equal(noida.fields.state, "Uttar Pradesh");
  assert.equal(noida.fields.rocOffice, "Noida");
});

test("reports multiple CIN field errors with 1-based positions", () => {
  const r = parse("X17A10XX2099ZZZ000000", opts);
  assert.equal(r.isValid, false);
  assert.ok(r.errors.some(e => e.code === "LISTING_STATUS" && e.positions?.includes(1)));
  assert.ok(r.errors.some(e => e.code === "INDUSTRY_CODE" && e.positions?.[0] === 4));
  assert.ok(r.errors.some(e => e.code === "ROC_CODE" && e.positions?.[0] === 7));
  assert.ok(r.errors.some(e => e.code === "YEAR_RANGE" && e.positions?.[0] === 9));
  assert.ok(r.errors.some(e => e.code === "COMPANY_TYPE" && e.positions?.[0] === 13));
  assert.ok(r.errors.some(e => e.code === "ZERO_REGISTRATION_NUMBER"));
});

test("does not silently repair O in a numeric field", () => {
  const r = parse("L17110MH1973PLCO19786", opts);
  const error = r.errors.find(e => e.code === "REGISTRATION_NUMBER");
  assert.ok(error);
  assert.match(error.suggestion ?? "", /019786/);
  assert.equal(error.correctedIdentifier, "L17110MH1973PLC019786");
  assert.deepEqual(error.positions, [16]);
});

test("offers complete CIN corrections for unambiguous O and I numeric typos", () => {
  const r = parse("U17O10MH2O15PLC01978O", opts);
  assert.equal(
    r.errors.find((e) => e.code === "INDUSTRY_CODE")?.correctedIdentifier,
    "U17010MH2O15PLC01978O",
  );
  assert.equal(
    r.errors.find((e) => e.code === "YEAR_FORMAT")?.correctedIdentifier,
    "U17O10MH2015PLC01978O",
  );
  assert.equal(
    r.errors.find((e) => e.code === "REGISTRATION_NUMBER")?.correctedIdentifier,
    "U17O10MH2O15PLC019780",
  );
});

test("reports an LLPIN space with a specific correction", () => {
  const r = parse("AAA 1234", opts);
  assert.equal(r.kind, "LLPIN");
  assert.equal(r.isValid, false);
  assert.equal(r.errors[0]?.code, "LLPIN_SEPARATOR");
  assert.equal(r.errors[0]?.suggestion, "Use: AAA-1234");
  assert.equal(r.errors[0]?.correctedIdentifier, "AAA-1234");
});

test("pinpoints a letter O in LLPIN digits and offers an explicit fix", () => {
  const r = parse("AAA-12O4", opts);
  assert.equal(r.kind, "LLPIN");
  assert.equal(r.isValid, false);
  assert.equal(r.errors[0]?.code, "LLPIN_DIGITS");
  assert.deepEqual(r.errors[0]?.positions, [7]);
  assert.equal(r.errors[0]?.suggestion, "Use: AAA-1204");
  assert.equal(r.errors[0]?.correctedIdentifier, "AAA-1204");
  assert.equal(r.normalized, "AAA-12O4");
});

test("suggests I-to-1 for an LLPIN digit without changing the normalized input", () => {
  const r = parse("AAA-12I4", opts);
  assert.equal(r.isValid, false);
  assert.deepEqual(r.errors[0]?.positions, [7]);
  assert.equal(r.errors[0]?.suggestion, "Use: AAA-1214");
  assert.equal(r.errors[0]?.correctedIdentifier, "AAA-1214");
  assert.equal(r.normalized, "AAA-12I4");
});

test("reports length", () => {
  const r = parse("L17110MH1973PLC", opts);
  assert.ok(r.errors.some(e => e.code === "CIN_LENGTH" && e.message.includes("15")));
});

test("reports internal spaces and offers compact form", () => {
  const r = parse("L17110 MH1973PLC019786", opts);
  assert.equal(r.isValid, false);
  const error = r.errors.find(e => e.code === "INTERNAL_SEPARATORS");
  assert.equal(error?.suggestion, "Use: L17110MH1973PLC019786");
});

test("warns but does not invalidate unusual listed private-company combination", () => {
  const r = parse("L62013MH2023PTC411571", opts);
  assert.equal(r.isValid, true);
  assert.ok(r.warnings.some(w => w.code === "UNUSUAL_LISTING_COMBINATION"));
});

test("accepts LLPIN with and without hyphen and normalizes dash variants", () => {
  for (const value of ["AAA-1234", "AAA1234", "aaa–1234"]) {
    const r = parse(value, opts);
    assert.equal(r.isValid, true);
    assert.equal(r.fields.llpin, "AAA-1234");
    assert.equal(r.fields.state, "Not encoded");
    assert.equal(r.fields.year, "Not encoded");
  }
});

test("recognizes common other identifier formats", () => {
  assert.equal(parse("ABCDE1234F", opts).errors[0]?.code, "LIKELY_PAN");
  assert.equal(parse("27ABCDE1234F1Z5", opts).errors[0]?.code, "LIKELY_GSTIN");
  assert.equal(parse("12345678", opts).errors[0]?.code, "LIKELY_DIN");
});

test("identifies a possible foreign company number with cautious wording", () => {
  const r = parse("F01234", opts);
  assert.equal(r.kind, "OTHER");
  assert.equal(r.fields.kind, "OTHER");
  assert.equal(r.errors[0]?.code, "POSSIBLE_FOREIGN_COMPANY_NUMBER");
  assert.match(r.errors[0]?.message ?? "", /may be a foreign company registration number/i);
});

test("accepts curly quotation marks around an LLPIN", () => {
  const r = parse("“AAA-1234”", opts);
  assert.equal(r.kind, "LLPIN");
  assert.equal(r.isValid, true);
  assert.equal(r.fields.llpin, "AAA-1234");
});

test("identifies a long dash inside a CIN as a separator, not an extra character", () => {
  const r = parse("L17110MH1973PLC–019786", opts);
  assert.equal(r.kind, "CIN");
  assert.equal(r.isValid, false);
  assert.ok(r.errors.some((e) => e.code === "INTERNAL_SEPARATORS"));
  assert.ok(!r.errors.some((e) => e.code === "CIN_LENGTH"));
  const separatorError = r.errors.find((e) => e.code === "INTERNAL_SEPARATORS");
  assert.match(separatorError?.message ?? "", /en dash \(–\)/i);
  assert.deepEqual(separatorError?.positions, [16]);
  assert.equal(separatorError?.suggestion, "Use: L17110MH1973PLC019786");
  assert.equal(separatorError?.correctedIdentifier, "L17110MH1973PLC019786");
});

test("classifies a CIN missing its leading listing character as a 20-character CIN", () => {
  const r = parse("17110MH1973PLC019786", opts);
  assert.equal(r.kind, "CIN");
  assert.ok(r.errors.some((e) => e.code === "CIN_LENGTH" && e.message.includes("20 characters; exactly 21")));
});

test("batch parser skips blank lines, keeps line numbers and marks duplicates", () => {
  const rows = parseLines("AAA-1234\n\nAAA1234\nL17110MH1973PLC019786", opts);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].lineNumber, 1);
  assert.equal(rows[1].lineNumber, 3);
  assert.equal(rows[1].duplicate, true);
  assert.equal(rows[2].lineNumber, 4);
});

test("batch parser marks equivalent CINs with Unicode separators as duplicates", () => {
  const rows = parseLines(
    "U62099MR2026PTC476768\nU62099MR2026PTC–476768",
    opts,
  );
  assert.equal(rows[1].duplicate, true);
});

test("batch parser handles 5,000 identifiers and keeps the final source line number", () => {
  const count = 5_000;
  const rows = parseLines(
    Array.from({ length: count }, () => "U62099MR2026PTC476768").join("\n"),
    opts,
  );
  assert.equal(rows.length, count);
  assert.equal(rows[0].lineNumber, 1);
  assert.equal(rows.at(-1)?.lineNumber, count);
  assert.equal(rows.at(-1)?.duplicate, true);
});

test("detects two identifiers on one line", () => {
  const r = parse("AAA-1234 BBB-5678", opts);
  assert.ok(r.errors.some(e => e.code === "MULTIPLE_IDENTIFIERS"));
});

test("strips wrapping quotes, trailing commas, and invisible format chars", () => {
  const r = parse('"\u200BL17110MH1973PLC019786",', opts);
  assert.equal(r.isValid, true);
});

test("uses injected current year", () => {
  assert.equal(parse("U62099DC2027PTC471346", { currentYear: 2026 }).isValid, false);
  assert.equal(parse("U62099DC2027PTC471346", { currentYear: 2027 }).isValid, true);
});
