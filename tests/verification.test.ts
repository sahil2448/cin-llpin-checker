import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  getVerificationConfig,
  verifyIdentifiers,
} from "../src/lib/filesure.js";

const activeCompany = {
  data: {
    company: "EXAMPLE PRIVATE LIMITED",
    masterData: {
      companyData: {
        llpStatus: "Active",
        dateOfIncorporation: "08/12/2015",
        classOfCompany: "Private",
        MCAMDSCompanyAddress: [
          {
            addressType: "Registered Address",
            streetAddress: "10th Floor",
            city: "Gurugram",
            district: "Gurgaon",
            state: "Haryana",
            postalCode: "122001",
            country: "India",
          },
          {
            addressType: "Correspondence Address",
            streetAddress: "Do not include this",
            state: "Delhi",
          },
        ],
      },
    },
  },
  meta: { updatedAt: "2026-12-05T14:43:16.000Z" },
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("configuration reports only safe key metadata", () => {
  assert.deepEqual(getVerificationConfig(undefined), {
    configured: false,
    testKey: false,
    liveKeyDisabled: false,
    costPerRecordINR: 5,
    maxBatchSize: 20,
  });
  assert.deepEqual(getVerificationConfig("fsk_test_sensitive"), {
    configured: true,
    testKey: true,
    liveKeyDisabled: false,
    costPerRecordINR: 5,
    maxBatchSize: 20,
  });
  assert.deepEqual(getVerificationConfig("fsk_live_sensitive"), {
    configured: false,
    testKey: false,
    liveKeyDisabled: true,
    costPerRecordINR: 5,
    maxBatchSize: 20,
  });
});

test("verifies format-valid identifiers with documented type and sanitizes fields", async () => {
  const requests: Array<{ url: URL; headers: Headers }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    requests.push({
      url: new URL(String(input)),
      headers: new Headers(init?.headers),
    });
    return jsonResponse(activeCompany);
  };

  const [cin, llpin] = await verifyIdentifiers(
    ["U62099MR2026PTC476768", "AAA-1234"],
    "fsk_test_mock",
    fetcher,
  );

  assert.equal(requests[0].url.pathname, "/v1/companies/U62099MR2026PTC476768");
  assert.equal(requests[0].url.searchParams.get("idType"), "cin");
  assert.equal(requests[1].url.searchParams.get("idType"), "llpin");
  assert.equal(requests[0].headers.get("x-api-key"), "fsk_test_mock");
  assert.equal(cin.status, "found");
  assert.deepEqual(cin.record, {
    name: "EXAMPLE PRIVATE LIMITED",
    status: "Active",
    incorporationDate: "08/12/2015",
    companyClass: "Private",
    registeredAddress: "10th Floor, Gurugram, Gurgaon, Haryana, 122001, India",
    registeredState: "Haryana",
    providerUpdatedAt: "2026-12-05T14:43:16.000Z",
  });
  assert.equal(llpin.status, "found");
});

test("extracts LLP name, state from the ROC jurisdiction and incorporation year", async () => {
  const fetcher: typeof fetch = async () =>
    jsonResponse({
      data: {
        cin: "AAB-8737",
        company: "DELOITTE HASKINS & SELLS LLP",
        masterData: {
          companyData: {
            companyType: "LLP",
            dateOfIncorporation: "11/20/2013",
            llpStatus: "Active",
            rocName: "Registrar of Companies, Maharashtra, Mumbai",
          },
        },
      },
      meta: { updatedAt: "2026-11-22T02:01:26.000Z" },
    });

  const [result] = await verifyIdentifiers(
    ["AAB-8737"],
    "fsk_test_mock",
    fetcher,
  );

  assert.equal(result.status, "found");
  assert.equal(result.record?.name, "DELOITTE HASKINS & SELLS LLP");
  assert.equal(result.record?.status, "Active");
  assert.equal(result.record?.incorporationDate, "11/20/2013");
  assert.equal(result.record?.rocState, "Maharashtra");
  assert.equal(result.record?.providerUpdatedAt, "2026-11-22T02:01:26.000Z");
  assert.equal(result.record?.registeredState, undefined);
});

test("does not call FileSure for malformed identifiers", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls += 1;
    return jsonResponse(activeCompany);
  };

  const [result] = await verifyIdentifiers(
    ["U62099ZZ2026PTC476768"],
    "fsk_test_mock",
    fetcher,
  );
  assert.equal(calls, 0);
  assert.equal(result.status, "invalid_input");
});

test("never sends live API keys to FileSure", async () => {
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls += 1;
    return jsonResponse(activeCompany);
  };

  const [result] = await verifyIdentifiers(
    ["U62099MR2026PTC476768"],
    "fsk_live_sensitive",
    fetcher,
  );
  assert.equal(calls, 0);
  assert.equal(result.status, "unavailable");
  assert.match(result.message, /live-key lookups are disabled/i);
});

test("keeps sandbox limitation and missing record distinct", async () => {
  const fetcher: typeof fetch = async (input) => {
    const identifier = new URL(String(input)).pathname.split("/").pop();
    return identifier === "U62099MR2026PTC476768"
      ? jsonResponse({ error: { code: "SANDBOX_ONLY" } }, 403)
      : jsonResponse({ error: { code: "COMPANY_NOT_FOUND" } }, 404);
  };

  const results = await verifyIdentifiers(
    ["U62099MR2026PTC476768", "U62099ME2026PTC475036"],
    "fsk_test_mock",
    fetcher,
  );
  assert.equal(results[0].status, "sandbox_only");
  assert.equal(results[1].status, "no_record");
  assert.match(results[1].message, /not proof/i);
});

test("maps authentication, balance, rate limit and provider failures to unavailable", async () => {
  for (const statusCode of [401, 402, 429, 503]) {
    const fetcher: typeof fetch = async () =>
      jsonResponse({ error: { code: `HTTP_${statusCode}` } }, statusCode);
    const [result] = await verifyIdentifiers(
      ["U62099MR2026PTC476768"],
      "fsk_test_mock",
      fetcher,
    );
    assert.equal(result.status, "unavailable", `HTTP ${statusCode}`);
    assert.match(result.message, new RegExp(`HTTP ${statusCode}|FileSure`));
  }
});

test("returns per-record results when part of a batch is rate limited", async () => {
  const fetcher: typeof fetch = async (input) =>
    new URL(String(input)).pathname.endsWith("476768")
      ? jsonResponse(activeCompany)
      : jsonResponse({ error: { code: "RATE_LIMITED" } }, 429);

  const results = await verifyIdentifiers(
    ["U62099MR2026PTC476768", "U62099ME2026PTC475036"],
    "fsk_test_mock",
    fetcher,
  );
  assert.deepEqual(results.map((result) => result.status), ["found", "unavailable"]);
});

test("classifies a returned non-active status without calling it missing", async () => {
  const fetcher: typeof fetch = async () =>
    jsonResponse({
      data: {
        company: "INACTIVE LIMITED",
        masterData: { companyData: { llpStatus: "Dormant" } },
      },
    });

  const [result] = await verifyIdentifiers(
    ["U62099MR2026PTC476768"],
    "fsk_test_mock",
    fetcher,
  );
  assert.equal(result.status, "found_inactive");
  assert.match(result.message, /Dormant/);
});
