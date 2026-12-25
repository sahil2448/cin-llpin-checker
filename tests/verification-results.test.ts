import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseLines } from "../src/lib/parser.js";
import { associateVerificationResults } from "../src/lib/verification-results.js";

test("associates the reported FileSure sample response with its parsed rows", () => {
  const rows = parseLines(
    "AAA-1234\nL17110MH1973PLC019786\nU62013MH2023PTC411571",
    { currentYear: 2026 },
  );
  const response = {
    results: [
      {
        identifier: "AAA-1234",
        status: "sandbox_only",
        message: "Not in sandbox.",
      },
      {
        identifier: "L17110MH1973PLC019786",
        status: "sandbox_only",
        message: "Not in sandbox.",
      },
      {
        identifier: "U62013MH2023PTC411571",
        status: "sandbox_only",
        message: "Not in sandbox.",
      },
    ],
  };

  const mapped = associateVerificationResults(rows, response);

  assert.equal(mapped.size, 3);
  assert.equal(mapped.get("AAA1234")?.status, "sandbox_only");
  assert.equal(mapped.get("L17110MH1973PLC019786")?.status, "sandbox_only");
  assert.equal(mapped.get("U62013MH2023PTC411571")?.status, "sandbox_only");
});

test("maps found LLP and company records, including the returned state/address", () => {
  const rows = parseLines(
    "AAB-8737\nU74999HR2015FTC056386",
    { currentYear: 2026 },
  );
  const response = {
    results: [
      {
        identifier: "AAB-8737",
        status: "found",
        message: "Record found in FileSure. Provider status: Active.",
        record: {
          name: "DELOITTE HASKINS & SELLS LLP",
          status: "Active",
          incorporationDate: "11/20/2013",
          registeredAddress: "One International Center, Tower 3, Mumbai, Maharashtra, 400013, India",
          registeredState: "Maharashtra",
          rocState: "Maharashtra",
          providerUpdatedAt: "2026-12-24T19:32:53.291Z",
        },
      },
      {
        identifier: "U74999HR2015FTC056386",
        status: "found",
        message: "Record found in FileSure. Provider status: Active.",
        record: {
          name: "CARS24 SERVICES PRIVATE LIMITED",
          status: "Active",
          incorporationDate: "08/12/2015",
          companyClass: "Private",
          registeredAddress: "10th Floor, Tower B, Gurugram, Haryana, 122001, India",
          registeredState: "Haryana",
          providerUpdatedAt: "2026-12-22T23:29:37.044Z",
        },
      },
    ],
  };

  const mapped = associateVerificationResults(rows, response);

  assert.equal(mapped.get("AAB8737")?.record?.name, "DELOITTE HASKINS & SELLS LLP");
  assert.equal(mapped.get("AAB8737")?.record?.registeredState, "Maharashtra");
  assert.equal(mapped.get("AAB8737")?.record?.registeredAddress?.startsWith("One International"), true);
  assert.equal(mapped.get("U74999HR2015FTC056386")?.record?.name, "CARS24 SERVICES PRIVATE LIMITED");
  assert.equal(mapped.get("U74999HR2015FTC056386")?.record?.companyClass, "Private");
});

test("associates identifiers case-insensitively and across equivalent dash forms", () => {
  const [row] = parseLines("aab‐8737", { currentYear: 2026 });
  const mapped = associateVerificationResults(
    [row],
    {
      results: [
        {
          identifier: "AAB-8737",
          status: "found",
          message: "Record found.",
          record: { name: "EXAMPLE LLP" },
        },
      ],
    },
  );

  assert.equal(mapped.get("AAB8737")?.record?.name, "EXAMPLE LLP");
});

test("reports malformed or incomplete API result lists instead of silently dropping them", () => {
  const rows = parseLines("AAA-1234", { currentYear: 2026 });

  assert.throws(
    () => associateVerificationResults(rows, { results: [] }),
    /returned 0 results for 1 identifiers/,
  );
  assert.throws(
    () => associateVerificationResults(rows, { results: [{ identifier: "AAA-1234" }] }),
    /invalid verification response/,
  );
});
