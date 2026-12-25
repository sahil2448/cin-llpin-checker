import {
  extractIdentifierCandidates,
  MAX_EXTRACTED_CHARACTERS,
} from "./document-import-core.js";

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const SUPPORTED_EXTENSIONS = [
  ".xlsx",
  ".xls",
  ".csv",
  ".tsv",
  ".txt",
  ".docx",
  ".pdf",
];

export async function extractIdentifiersFromFile(file: File): Promise<string> {
  if (file.size > MAX_FILE_SIZE) {
    throw new Error("This file is over the 20 MB limit. Choose a smaller file.");
  }

  const extension = `.${file.name.split(".").pop()?.toLowerCase() ?? ""}`;
  if (!SUPPORTED_EXTENSIONS.includes(extension)) {
    throw new Error(
      "Unsupported file type. Choose an Excel, CSV, TSV, TXT, DOCX or PDF file.",
    );
  }

  let text: string;
  if (extension === ".txt") {
    text = await file.text();
  } else if (extension === ".docx") {
    const { docxText } = await import("./docx-import.js");
    text = await docxText(await file.arrayBuffer());
  } else {
    const bytes = await file.arrayBuffer();
    if (extension === ".pdf") {
      const { pdfText } = await import("./pdf-import.js");
      text = await pdfText(bytes);
    } else {
      const { workbookText } = await import("./spreadsheet-import.js");
      text = workbookText(bytes);
    }
  }

  if (text.length > MAX_EXTRACTED_CHARACTERS) {
    throw new Error(
      "Extracted document text is over the 250,000-character limit. Split the file into smaller batches.",
    );
  }

  const identifiers = extractIdentifierCandidates(text);
  if (!identifiers.length) {
    throw new Error("No CIN- or LLPIN-shaped identifiers were found in this file.");
  }
  const input = identifiers.join("\n");
  if (input.length > MAX_EXTRACTED_CHARACTERS) {
    throw new Error(
      "The file contains too many identifiers for one batch. Split it into smaller files.",
    );
  }
  return input;
}

