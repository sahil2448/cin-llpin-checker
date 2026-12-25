import {
  getVerificationConfig,
  MAX_VERIFICATION_BATCH,
  verifyIdentifiers,
} from "./filesure.js";

export interface VerificationApiResponse {
  statusCode: number;
  body: unknown;
  allow?: string;
}

function hasIdentifierList(
  value: unknown,
): value is { identifiers: string[] } {
  if (typeof value !== "object" || value === null || !("identifiers" in value)) {
    return false;
  }
  const identifiers = value.identifiers;
  return (
    Array.isArray(identifiers) &&
    identifiers.every(
      (identifier: unknown) =>
        typeof identifier === "string" &&
        identifier.length > 0 &&
        identifier.length <= 64,
    )
  );
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

export async function handleVerificationApi(
  method: string | undefined,
  rawBody: unknown,
  apiKey: string | undefined,
): Promise<VerificationApiResponse> {
  if (method === "GET") {
    return {
      statusCode: 200,
      body: getVerificationConfig(apiKey),
    };
  }

  if (method !== "POST") {
    return {
      statusCode: 405,
      allow: "GET, POST",
      body: { error: "Method not allowed." },
    };
  }

  if (!apiKey || !apiKey.startsWith("fsk_test_")) {
    return {
      statusCode: 503,
      body: {
        error: apiKey?.startsWith("fsk_live_")
          ? "Live-key lookups are disabled on this public endpoint to prevent unapproved wallet charges. Configure a free test key."
          : "Record verification is not configured. Set FILESURE_TEST_API_KEY to a FileSure test key in the server environment.",
      },
    };
  }

  const body = typeof rawBody === "string" ? parseJson(rawBody) : rawBody;
  if (
    !hasIdentifierList(body) ||
    body.identifiers.length < 1 ||
    body.identifiers.length > MAX_VERIFICATION_BATCH
  ) {
    return {
      statusCode: 400,
      body: {
        error: `Provide between 1 and ${MAX_VERIFICATION_BATCH} identifier strings, each no longer than 64 characters.`,
      },
    };
  }

  return {
    statusCode: 200,
    body: { results: await verifyIdentifiers(body.identifiers, apiKey) },
  };
}
