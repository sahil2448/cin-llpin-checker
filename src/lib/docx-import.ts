import mammoth from "mammoth/mammoth.browser.js";

export async function docxText(bytes: ArrayBuffer): Promise<string> {
  const result = await mammoth.extractRawText({ arrayBuffer: bytes });
  return result.value;
}
