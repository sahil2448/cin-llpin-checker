import type { VercelRequest, VercelResponse } from "@vercel/node";
import { handleVerificationApi } from "../src/lib/verification-api.js";

const API_KEY = process.env.FILESURE_TEST_API_KEY;

export default async function handler(
  request: VercelRequest,
  response: VercelResponse,
): Promise<VercelResponse> {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");

  const result = await handleVerificationApi(
    request.method,
    request.body,
    API_KEY,
  );
  if (result.allow) response.setHeader("Allow", result.allow);
  return response.status(result.statusCode).json(result.body);
}
