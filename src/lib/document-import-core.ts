export const MAX_EXTRACTED_CHARACTERS = 250_000;

export function extractIdentifierCandidates(text: string): string[] {
  const pattern =
    /(?<![A-Z0-9])(?:[LU]\d{5}[A-Z0-9]{14,16}|[A-Z]{3}[-\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]?(?=[A-Z0-9]{3,5}(?![A-Z0-9]))(?=[A-Z0-9]{0,5}\d)[A-Z0-9]{3,5})(?![A-Z0-9])/gi;
  return [...text.matchAll(pattern)].map(([identifier]) => identifier);
}

