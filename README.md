# CIN & LLPIN Checker

An independent prototype for checking Indian CIN and LLPIN formats in batches. Format validation runs locally in the browser. An optional, deliberate FileSure lookup can check whether its master-data service returns a record.

This is not the official FileSure website. A format-valid identifier is not proof that an entity legally exists, is active, or has current MCA data.

## CIN and LLPIN format assumptions

- A CIN is 21 characters: listed/unlisted marker (`L`/`U`), five-digit industry code, two-character ROC code, four-digit incorporation year, three-character company type, and six-digit registration number.
- The parser checks the year against a lower bound of 1850 and the current year. It flags unknown ROC/type codes, malformed numeric fields, and an all-zero registration number. It does not verify an identifier against MCA.
- An LLPIN is three letters and four digits, with or without a hyphen. The parser normalizes it to `AAA-1234`. State, year and listing status are not encoded in an LLPIN.
- Input normalization handles case, wrapping quotes, trailing commas, invisible formatting characters and common Unicode dash variants. For unambiguous corrections (such as `O`/`I` in numeric fields or removable separators), the results show the complete suggested identifier and an **Apply suggested fix** button directly in the result row/card, outside the collapsible details. Applying it updates only that input line and reruns the batch; corrections are never applied silently.
- Blank lines are ignored while source line numbers are preserved. Repeated identifiers are marked as duplicates.

### Recognized codes

The CIN parser currently recognizes these ROC/state codes:

`AN AP AR AS BR CH CT DD DL DN GA GJ HP HR JH JK KA KL LD LH MH ML MN MP MR ME MZ NL OD OR PB PN PY RJ SK TG TS TN TZ TR UP UW UR UT WB DC WR`

`MR`, `ME`, `UW`, `DC` and `WR` map to a state and a separate ROC office: Mumbai-II, Nagpur, Noida, Delhi-II and Kolkata-II respectively. Other split-office mappings currently included are `PN` (Pune) and `TZ` (Coimbatore). `OR`/`OD`, `TG`/`TS`, and `UR`/`UT` are recognized aliases.

Recognized company type codes are `PTC`, `PLC`, `OPC`, `NPL`, `FTC`, `FLC`, `GOI`, `SGC`, `GAP`, `GAT`, `ULL` and `ULT`. Some interpretations in secondary sources are disputed; the parser labels the descriptions for `FLC`, `GAP` and `GAT` as disputed. These descriptions are practical format hints, not legal determinations.

## Verification layers

### Layer 1: Format validation

Local TypeScript parser; free, immediate and offline. It decodes the format and reports errors, positions, suggestions, warnings, duplicates and line numbers. It does not contact FileSure or the MCA.

### Layer 2: FileSure master-data lookup

An optional lookup initiated by the user for unique, format-valid identifiers on the current results page. The browser calls the same-origin `/api/verify` endpoint; the Vercel Function and local Vite middleware share the same handler. Only server-side code reads `FILESURE_TEST_API_KEY` and calls the documented `GET /v1/companies/{identifier}` endpoint with `x-api-key`. It sends the documented `idType` (`cin` or `llpin`) and returns only documented master-data fields: record name, provider status, incorporation date, company class, registered address/state when supplied, and provider update time when supplied.

The results dashboard associates each response to its normalized identifier, shows a batch summary, and reports a visible error instead of silently dropping unmatched responses. Column headers open an apply/cancel sort dialog; on small screens a responsive sort sheet offers the same options above the result cards.

### Results dashboard and export

The five summary cards (total identifiers, valid formats, invalid formats, warnings, and duplicates) filter the results when selected; the displayed counts remain totals for the complete batch. The table is paginated at 20 rows, keeps the identity column fixed while the other columns scroll, and switches to responsive result cards on small screens. **Export filtered CSV** downloads the rows currently shown by the selected filter, including parser findings and available FileSure fields.

### Import from documents and Google Drive

The input panel can scan local `.xlsx`, `.xls`, `.csv`, `.tsv`, `.txt`, `.docx`, and text-based `.pdf` files for CIN/LLPIN-shaped values. Excel imports scan every worksheet; PDF import reads selectable text and does not perform OCR. Files are parsed in the browser and are not uploaded to this app. Files are limited to 20 MB, and extracted text/input is limited to 250,000 characters. The same importer is used after selecting a file in Google Drive.

Google Drive is optional and requires a Google Cloud project: enable the Google Drive API and Picker API, configure the OAuth consent screen and an OAuth web client ID, and set the app's allowed JavaScript origin. Set `VITE_GOOGLE_API_KEY` and `VITE_GOOGLE_CLIENT_ID` in the local environment or deployment build environment, then restart/rebuild the app. Restrict the API key to the app's origins and relevant APIs. The picker requests the limited `drive.file` scope after the user chooses Drive import; the access token is held only in memory. Google Sheets are exported as CSV (first sheet), Google Docs as plain text, and Google Slides as PDF. Uploaded Office files and PDFs are downloaded directly by the browser from Google and parsed locally. Without these optional settings, local upload and paste still work.

The Drive integration depends on valid Google Cloud configuration and account authorization; it is not required for local document import. A successful Drive import has not been confirmed end-to-end for this project. In particular, an invalid Picker developer key points to Google API key/project restrictions or API enablement, while OAuth Testing-mode access requires the account to be added as a test user.

### FileSure limits and data interpretation

- Live master-data reads are listed at **₹5 per successful call, excluding GST**. Failed calls are not charged. This prototype displays the sandbox cost (₹0) before lookup and asks for confirmation when more than five unique identifiers are on the page.
- FileSure test keys are free but restricted to the sandbox allowlist. A `SANDBOX_ONLY` response means the identifier is outside that list, not that the entity does not exist.
- This public prototype intentionally accepts **test keys only**. Live keys are rejected by the proxy: a public anonymous endpoint cannot reliably enforce the wallet owner's consent, and UI confirmation alone would be bypassable with a direct request. Live lookups need an authenticated and abuse-protected design before they can be enabled.
- FileSure’s regular master-data response is its periodically refreshed copy; this application does not call the separate paid MCA refresh endpoint.
- LLPIN format does not encode state, incorporation year or listing status. The app fills name, state, incorporation year and class only from a returned FileSure record; it never derives those facts from the LLPIN itself. Without a returned provider field, the dashboard explicitly says it is not encoded or unavailable.
- For LLP state, a returned registered-address state is preferred. If FileSure supplies no address but its `rocName` explicitly names a state/UT, the dashboard labels that as **ROC jurisdiction**, not as a verified registered-address state.
- Free data alternative: use the official [MCA Master Data lookup](https://www.mca.gov.in/content/mca/global/en/mca/master-data/MDS.html) manually by LLPIN and check the portal's current access requirements. I did not find a verified, unrestricted free live API for arbitrary LLPINs. FileSure's free test tier returns registry-backed data only for its sandbox allowlist (the API docs show sample LLPINs); its live master-data calls are ₹5 each. For authoritative decisions, check MCA directly and note the result date.
- A provider 404 is displayed as “No record returned by FileSure,” not as proof of legal non-existence. Authentication, balance, rate-limit, network and provider errors remain distinct from positive record results.
- The proxy does not fetch directors, charges, financials, filings, documents or other out-of-scope information.
- Automated tests use mocked FileSure API responses; they do not make live FileSure requests or incur provider charges.

Use a test key for development. Put it in `.env.local` as `FILESURE_TEST_API_KEY`; never use a `VITE_`-prefixed name. For Vercel, configure a FileSure test key as the server-side `FILESURE_TEST_API_KEY` project environment variable. Do not commit `.env` files or share keys in chat. The repository’s `.gitignore` excludes environment files and the supplied local test-key text file.

## Local development

Requirements: Node.js 20.19+ and npm.

```sh
npm install
npm test
npm run build
npm run dev
```

`npm run dev` serves both the front end and a local `/api/verify` middleware, so no Vercel CLI is needed for local testing. The middleware reads `FILESURE_TEST_API_KEY` from `.env` or `.env.local` on the server and never exposes its value to the browser. Without a configured test key, Layer 1 continues to work and the record lookup stays unavailable with a clear explanation.

## Deploy

1. Import the GitHub repository into Vercel using the Vite preset; the repository does not need to be public.
2. Keep the default build command (`npm run build`) and output directory (`dist`).
3. Add a FileSure **test key** as `FILESURE_TEST_API_KEY` in Vercel project settings. The public proxy rejects live keys.
4. If enabling Google Drive, add `VITE_GOOGLE_API_KEY` and `VITE_GOOGLE_CLIENT_ID` as build environment variables and authorize the deployed origin in Google Cloud.
5. Deploy and smoke-test format validation, document import, and the test-key sandbox lookup. A successful test-key lookup is not a live or authoritative MCA verification.

## Tests

```sh
npm test
npm run build
```

The suite includes the supplied parser cases, a regression for Unicode-separator duplicate detection, batch stress coverage, CSV formula-injection protection, API route validation, and mocked FileSure response handling. No paid live API request is used by the test suite.

## Data and design references

FileSure data is sourced from MCA and other sources described by FileSure. Its service terms state that records are provided as-is and may be incomplete, inaccurate or delayed. Verify important legal or business decisions against authoritative sources. Local screenshots and computed-style references are kept under `references/` and excluded from version control; personal/account details from those images are not copied into the app.

Before submission, add complete, unedited AI conversation exports to `ai-chats/` and record a short walkthrough video (10 minutes or less) covering the app, design, code, and an AI mistake you caught and corrected.
