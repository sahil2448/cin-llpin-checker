import { parse } from "./parser.js";

export type VerificationStatus =
  | "found"
  | "found_inactive"
  | "no_record"
  | "sandbox_only"
  | "unavailable"
  | "invalid_input";

export interface VerificationRecord {
  name?: string;
  status?: string;
  incorporationDate?: string;
  companyClass?: string;
  registeredAddress?: string;
  registeredState?: string;
  rocState?: string;
  providerUpdatedAt?: string;
}

export interface VerificationResult {
  identifier: string;
  status: VerificationStatus;
  message: string;
  record?: VerificationRecord;
}

export interface VerificationConfig {
  configured: boolean;
  testKey: boolean;
  liveKeyDisabled: boolean;
  costPerRecordINR: number;
  maxBatchSize: number;
}

export const MAX_VERIFICATION_BATCH = 20;
const VERIFICATION_COST_INR = 5;
const MAX_CONCURRENCY = 3;

type JsonObject = Record<string, unknown>;
type FetchLike = typeof fetch;

export function getVerificationConfig(apiKey: string | undefined): VerificationConfig {
  const testKey = apiKey?.startsWith("fsk_test_") ?? false;
  return {
    configured: testKey,
    testKey,
    liveKeyDisabled: apiKey?.startsWith("fsk_live_") ?? false,
    costPerRecordINR: VERIFICATION_COST_INR,
    maxBatchSize: MAX_VERIFICATION_BATCH,
  };
}

function asObject(value: unknown): JsonObject | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

function textField(...values: unknown[]): string | undefined {
  const value = values.find((entry) => typeof entry === "string" && entry.trim());
  return typeof value === "string" ? value.slice(0, 500) : undefined;
}

function registeredAddressFields(
  companyData: JsonObject,
): Pick<VerificationRecord, "registeredAddress" | "registeredState" | "rocState"> {
  const addresses = companyData.MCAMDSCompanyAddress;
  const rocName = textField(companyData.rocName);
  const registeredAddress = Array.isArray(addresses)
    ? addresses
        .map(asObject)
        .find((address) => address?.addressType === "Registered Address")
    : undefined;
  const addressParts = registeredAddress
    ? [
        registeredAddress.streetAddress,
        registeredAddress.city,
        registeredAddress.district,
        registeredAddress.state,
        registeredAddress.postalCode,
        registeredAddress.country,
      ].filter((part): part is string => typeof part === "string" && Boolean(part.trim()))
    : [];
  const addressText = addressParts.length
    ? addressParts.join(", ").slice(0, 500)
    : undefined;
  const registeredState = registeredAddress
    ? textField(registeredAddress.state)
    : undefined;
  const rocState = rocName ? stateFromRocName(rocName) : undefined;

  return {
    ...(addressText ? { registeredAddress: addressText } : {}),
    ...(registeredState ? { registeredState } : {}),
    ...(rocState ? { rocState } : {}),
  };
}

const ROC_STATE_NAMES = [
  "Andaman and Nicobar Islands",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Dadra and Nagar Haveli",
  "Daman and Diu",
  "Arunachal Pradesh",
  "Andhra Pradesh",
  "Himachal Pradesh",
  "Jammu and Kashmir",
  "Madhya Pradesh",
  "Uttar Pradesh",
  "Chhattisgarh",
  "West Bengal",
  "Uttarakhand",
  "Maharashtra",
  "Jharkhand",
  "Meghalaya",
  "Tamil Nadu",
  "Rajasthan",
  "Karnataka",
  "Telangana",
  "Nagaland",
  "Manipur",
  "Mizoram",
  "Tripura",
  "Sikkim",
  "Odisha",
  "Punjab",
  "Gujarat",
  "Kerala",
  "Assam",
  "Bihar",
  "Goa",
  "Delhi",
  "Ladakh",
  "Chandigarh",
  "Lakshadweep",
  "Puducherry",
  "Haryana",
].sort((left, right) => right.length - left.length);

function stateFromRocName(rocName: string): string | undefined {
  for (const state of ROC_STATE_NAMES) {
    const escaped = state.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(^|[^A-Za-z])${escaped}(?=$|[^A-Za-z])`, "i").test(rocName)) {
      return state;
    }
  }
  return undefined;
}

function errorDetails(payload: unknown): { code?: string; message?: string } {
  const root = asObject(payload);
  const error = asObject(root?.error) ?? root;
  return {
    code: textField(error?.code),
    message: textField(error?.message),
  };
}

function providerFailure(
  identifier: string,
  statusCode: number,
  code?: string,
): VerificationResult {
  if (statusCode === 403 && code === "SANDBOX_ONLY") {
    return {
      identifier,
      status: "sandbox_only",
      message: "This identifier is not included in FileSure's test-key sandbox. This does not establish whether it exists.",
    };
  }

  if (statusCode === 404 || code === "NOT_FOUND" || code === "COMPANY_NOT_FOUND") {
    return {
      identifier,
      status: "no_record",
      message: "FileSure returned no record. This is not proof that the entity does not legally exist.",
    };
  }

  const messages: Record<number, string> = {
    401: "FileSure rejected the API credentials.",
    402: "FileSure reports insufficient wallet balance.",
    429: "FileSure rate-limited the request. Please wait before retrying.",
  };
  return {
    identifier,
    status: "unavailable",
    message: messages[statusCode] ?? `FileSure verification is unavailable (HTTP ${statusCode}).`,
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  operation: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (nextIndex < items.length) {
        const index = nextIndex++;
        results[index] = await operation(items[index]);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

export async function verifyIdentifier(
  identifier: string,
  apiKey: string,
  fetcher: FetchLike = fetch,
): Promise<VerificationResult> {
  if (!apiKey.startsWith("fsk_test_")) {
    return {
      identifier,
      status: "unavailable",
      message: "This public prototype accepts free FileSure test keys only; live-key lookups are disabled.",
    };
  }

  const parsed = parse(identifier, { currentYear: new Date().getFullYear() });
  if (!parsed.isValid || (parsed.kind !== "CIN" && parsed.kind !== "LLPIN")) {
    return {
      identifier,
      status: "invalid_input",
      message: "Only format-valid CINs and LLPINs can be sent for record verification.",
    };
  }

  const idType = parsed.kind === "LLPIN" ? "llpin" : "cin";
  const url = new URL(
    `https://api.filesure.in/v1/companies/${encodeURIComponent(parsed.normalized)}`,
  );
  url.searchParams.set("idType", idType);

  let response: Response;
  try {
    response = await fetcher(url, {
      method: "GET",
      headers: {
        "x-api-key": apiKey,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(12_000),
    });
  } catch (error) {
    const message =
      error instanceof Error && error.name === "TimeoutError"
        ? "FileSure did not respond before the verification timed out."
        : "Could not reach FileSure. Check the connection and try again.";
    return { identifier, status: "unavailable", message };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return {
      identifier,
      status: "unavailable",
      message: "FileSure returned an unreadable response.",
    };
  }

  if (!response.ok) {
    const details = errorDetails(payload);
    return providerFailure(identifier, response.status, details.code);
  }

  const root = asObject(payload);
  const data = asObject(root?.data);
  const masterData = asObject(data?.masterData);
  const companyData = asObject(masterData?.companyData);
  if (!data || !companyData) {
    return {
      identifier,
      status: "unavailable",
      message: "FileSure returned an unexpected master-data response.",
    };
  }

  const status = textField(
    companyData.llpStatus,
    companyData.companyStatus,
    companyData.status,
    data.companyStatus,
  );
  const record: VerificationRecord = {
    name: textField(data.company, companyData.company),
    status,
    incorporationDate: textField(companyData.dateOfIncorporation),
    companyClass: textField(companyData.classOfCompany),
    ...registeredAddressFields(companyData),
    providerUpdatedAt: textField(asObject(root?.meta)?.updatedAt),
  };
  const hasRecordFields = Object.values(record).some(Boolean);
  if (!hasRecordFields) {
    return {
      identifier,
      status: "unavailable",
      message: "FileSure did not return the expected master-data fields.",
    };
  }

  const active = status?.toLowerCase() === "active";
  return {
    identifier,
    status: status && !active ? "found_inactive" : "found",
    message: status
      ? `Record found in FileSure. Provider status: ${status}.`
      : "Record found in FileSure. No status was provided.",
    record,
  };
}

export async function verifyIdentifiers(
  identifiers: string[],
  apiKey: string,
  fetcher: FetchLike = fetch,
): Promise<VerificationResult[]> {
  const uniqueIdentifiers = [...new Set(identifiers)];
  return mapWithConcurrency(
    uniqueIdentifiers,
    MAX_CONCURRENCY,
    (identifier) => verifyIdentifier(identifier, apiKey, fetcher),
  );
}
