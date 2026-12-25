import { strict as assert } from "node:assert";
import { test } from "node:test";
import { extractIdentifiersFromFile } from "../src/lib/document-import.js";
import * as XLSX from "xlsx";
import {
  extractIdentifierCandidates,
} from "../src/lib/document-import-core.js";
import { workbookText } from "../src/lib/spreadsheet-import.js";

test("extracts CIN and LLPIN candidates from mixed document text", () => {
  const text = [
    "Company: U74999HR2015FTC056386",
    "Incorrect digit: U74999HR2015FTC05638O",
    "LLPIN AAB-8737, and another AAA-1234.",
    "Wrong ROC: L17110XX1973PLC019786",
    "Future year: L17110MH2099PLC019786",
    "Letter O in registration: L17110MH1973PLCO19786",
  ].join("\n");

  assert.deepEqual(extractIdentifierCandidates(text), [
    "U74999HR2015FTC056386",
    "U74999HR2015FTC05638O",
    "AAB-8737",
    "AAA-1234",
    "L17110XX1973PLC019786",
    "L17110MH2099PLC019786",
    "L17110MH1973PLCO19786",
  ]);
});

test("extracts identifiers across all workbook sheets and ignores headings", () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ["Company name", "CIN"],
      ["Example Ltd", "U74999HR2015FTC056386"],
      ["Example LLP", "AAB-8737"],
    ]),
    "Companies",
  );
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([["Identifier"], ["AAA-1234"]]),
    "LLPs",
  );
  const bytes = XLSX.write(workbook, {
    bookType: "xlsx",
    type: "array",
  }) as ArrayBuffer;

  assert.deepEqual(
    extractIdentifierCandidates(workbookText(bytes)),
    ["U74999HR2015FTC056386", "AAB-8737", "AAA-1234"],
  );
});

test("imports identifiers from a local text document", async () => {
  const file = new File(
    ["Company CIN: U74999HR2015FTC056386\nLLPIN: AAB-8737"],
    "identifiers.txt",
    { type: "text/plain" },
  );

  assert.equal(
    await extractIdentifiersFromFile(file),
    "U74999HR2015FTC056386\nAAB-8737",
  );
});

test("reports when a supported document has no CIN/LLPIN-shaped values", async () => {
  const file = new File(["No company identifiers here."], "notes.txt", {
    type: "text/plain",
  });

  await assert.rejects(
    extractIdentifiersFromFile(file),
    /No CIN- or LLPIN-shaped identifiers were found/,
  );
});
