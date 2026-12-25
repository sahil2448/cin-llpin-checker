import * as XLSX from "xlsx";

export function workbookText(bytes: ArrayBuffer): string {
  const workbook = XLSX.read(bytes, { type: "array", cellDates: false });
  return workbook.SheetNames
    .flatMap((sheetName) => {
      const sheet = workbook.Sheets[sheetName];
      return sheet
        ? XLSX.utils.sheet_to_json<unknown[]>(sheet, {
            header: 1,
            raw: false,
            blankrows: false,
            defval: "",
          })
        : [];
    })
    .flat()
    .filter((value) => value !== null && value !== undefined)
    .map(String)
    .join("\n");
}
