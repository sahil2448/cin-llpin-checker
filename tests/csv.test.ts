import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createResultsCsv } from "../src/lib/csv.js";
import { parseLines } from "../src/lib/parser.js";

test("exports every supplied row and prefixes spreadsheet formulas", () => {
  const rows = parseLines(
    '=1+1\nU62099MR2026PTC476768\nAAA-1234',
    { currentYear: 2026 },
  );
  const csv = createResultsCsv(rows, new Map());
  assert.match(csv, /"'=1\+1"/);
  assert.match(csv, /U62099MR2026PTC476768/);
  assert.match(csv, /AAA-1234/);
  assert.equal(csv.split("\r\n").length, 4);
});

test("exports provider-returned LLP details without deriving them from the LLPIN", () => {
  const [row] = parseLines("AAB-8737", { currentYear: 2026 });
  const csv = createResultsCsv(
    [row],
    new Map([
      [
        "AAB8737",
        {
          identifier: "AAB-8737",
          status: "found",
          message: "Record found in FileSure.",
          record: {
            name: "DELOITTE HASKINS & SELLS LLP",
            status: "Active",
            incorporationDate: "11/20/2013",
            rocState: "Maharashtra",
            providerUpdatedAt: "2026-11-22T02:01:26.000Z",
          },
        },
      ],
    ]),
  );

  assert.match(csv, /DELOITTE HASKINS & SELLS LLP/);
  assert.match(csv, /11\/20\/2013/);
  assert.match(csv, /Maharashtra/);
  assert.match(csv, /2026-11-22T02:01:26\.000Z/);
});
