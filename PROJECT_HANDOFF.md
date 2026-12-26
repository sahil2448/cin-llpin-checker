# CIN / LLPIN Checker
## Project handoff and demo guide

This document is a from-scratch guide to the project: its goals, user-facing
features, technical structure, validation status, known limitations, and a
suggested demo sequence.

## 1. Project at a glance

The project is a browser-based tool for checking batches of Indian company
identifiers. It combines two separate checks:

1. **Format validation and decoding** — runs locally in the browser and does
   not require an external lookup.
2. **Optional FileSure record lookup** — asks FileSure for provider-supplied
   company or LLP details, when the user explicitly requests it.

It also imports identifiers from local documents and includes an optional
Google Drive Picker integration. The application is built as a responsive
results dashboard rather than a command-line or single-record lookup tool.

The central data rule is important: a syntactically valid identifier does not
prove that a company exists or is active. Likewise, an LLPIN does not encode
state, incorporation year, or listing status. Those facts are shown only when
they are encoded in a CIN or returned by FileSure; the app does not invent them.

## 2. How the project started

The work began in the `sahil2448/cin-llpin-checker` repository with the goal of
checking CINs and LLPINs in batches, explaining invalid formats, and presenting
the results in a polished, FileSure-inspired dashboard.

The requirements grew through successive refinements:

- Build reliable CIN and LLPIN parsing with actionable, field-specific errors.
- Decode relevant CIN fields without implying that format validation is an
  official registry confirmation.
- Add optional FileSure checks and display provider data in the results UI,
  not only in the network response.
- Make the table, sorting controls, and dashboard usable on small screens.
- Support file imports, then add a Google Drive file-picker option.
- Add export, summary filtering, and clear deployment and demo preparation
  guidance.

Two product constraints shaped the implementation:

- **Identifier structure is not a complete company profile.** A CIN encodes
  selected attributes; an LLPIN does not encode the same attributes. Names and
  current registered details must come from a data provider.
- **A FileSure test key is sandbox-limited.** A `sandbox_only` result means the
  identifier is outside that test key's allowlist. It does not mean the
  company or LLP does not exist.

## 3. What users can do

### Enter and validate a batch

- Paste multiple identifiers into the input area and choose **Check format**.
- The parser accepts CINs and LLPINs, handles lowercase input and common dash
  variants, and normalizes LLPINs to the familiar `AAA-1234` display form.
- For a CIN it decodes the listing marker, industry code, ROC code, year,
  company-type code, and registration number, with state/ROC and type
  descriptions where the parser has a recognized mapping.
- Blank lines are skipped; input line numbers are retained; equivalent
  identifiers are marked as duplicates.
- Errors identify the relevant problem and, where applicable, the character
  position. For unambiguous corrections, the UI shows the full suggested
  identifier and an **Apply suggested fix** button directly on the result
  row/card, outside the collapsible details. Applying a fix updates only that
  input line and reruns the batch; nothing changes silently.
- Warnings are distinct from invalid formats. An unusual combination can be
  flagged without being treated as invalid.
- Input/extracted text is capped at 250,000 characters. The parser test suite
  exercises a batch of 5,000 identifiers; the results dashboard displays rows
  in pages of 20.

### Read the results dashboard

- Five summary cards show **Identifiers**, **Format valid**, **Format invalid**,
  **With warnings**, and **Duplicates**.
- Each card is clickable and filters the table; the selected filter is visibly
  indicated. The cards continue to show counts for the full batch. Filter
  controls are also available near the table.
- On desktop, the company/LLP identity column stays fixed while the remaining
  columns can scroll horizontally. Cell values are centered, with a visible
  boundary separating the fixed identity area.
- Sortable headings open an apply/cancel sort dialog. The mobile layout uses
  responsive result cards and a compact sort sheet rather than relying on a
  wide desktop table.
- The responsive styling also covers the header/navigation, forms, buttons,
  summary cards, dashboard, and footer.
- The results include parser findings and, if available, FileSure-supplied
  name, status, incorporation date, address, state, ROC jurisdiction, company
  class, and provider update time.

### Check records through FileSure

- FileSure mode is opt-in: parsing alone does not make a provider request.
- The UI checks server configuration and shows a colored spinner while that
  configuration request is pending.
- Only unique, format-valid identifiers on the **current results page** are
  eligible; invalid formats are skipped and duplicates are checked once.
- The user sees the eligible count and estimated cost before starting a check.
- A confirmation is required when more than five unique identifiers are on
  the page.
- Provider results are matched back to rows case-insensitively and across
  equivalent dash forms. Incomplete or malformed result sets produce a visible
  error instead of disappearing from the UI.
- The UI distinguishes found, inactive, no-record, sandbox-only, invalid-input,
  and unavailable outcomes. A sandbox limitation is not presented as proof of
  non-existence.

The public endpoint intentionally accepts a FileSure **test key only**. Live
keys are disabled to prevent unapproved paid calls. FileSure's documented live
rate in the UI is ₹5 per successful record plus GST, but live lookup is not
enabled in this prototype.

### Import from documents

Local import supports `.xlsx`, `.xls`, `.csv`, `.tsv`, `.txt`, `.docx`, and
text-based `.pdf` files. Spreadsheet import scans every worksheet. The app
extracts CIN/LLPIN-shaped candidates and puts them into the normal validation
flow; it does not treat extraction as validation.

- Files are read and parsed in the browser; they are not uploaded to this app.
- Maximum file size: 20 MB.
- Maximum extracted text: 250,000 characters.
- Scanned/image-only PDFs are not OCR-processed and may yield no identifiers.

Google Drive import uses Google Identity Services for authorization and Google
Picker for file selection. The selected file is downloaded in the browser and
passed through the same local document parser. Google Sheets, Docs, and Slides
are exported to supported formats before parsing.

### Export

**Export filtered CSV** downloads the currently filtered result rows, including
parser findings and any returned FileSure fields. CSV cells are quoted and
spreadsheet-formula-like values are prefixed to reduce formula-injection risk.

## 4. How the application is put together

```text
Paste or import
      |
      v
Browser-side extraction (when a document is used)
      |
      v
Parser -> errors / warnings / decoded CIN fields / duplicate markers
      |
      v
Results dashboard -> filters / sort / paging / CSV export
      |
      +---- optional, explicit request ----> same-origin /api/verify
                                                 |
                                                 v
                                      Vercel handler or local Vite middleware
                                                 |
                                                 v
                                      FileSure test-key service
                                                 |
                                                 v
                                      validated provider results -> UI rows
```

The FileSure key stays in the server environment. The browser calls the
same-origin `/api/verify` endpoint rather than receiving or sending the key
directly. Shared request logic lives in `src/lib/verification-api.ts`; the
Vercel handler is `api/verify.ts`, and `vite.config.ts` provides the local
development middleware.

## 5. Technology used

- **React 19** for the UI and component state.
- **TypeScript** for the application, parser, and API types.
- **Vite** for local development and the production frontend build.
- **CSS** for the responsive FileSure-inspired interface, table, mobile cards,
  and sort transitions.
- **Node.js/npm** for dependency management, scripts, and tests.
- **Vercel serverless functions** for the deployed `/api/verify` endpoint.
- **FileSure API** for optional test-key record lookups.
- **SheetJS (`xlsx`)** for Excel and delimited spreadsheet reading.
- **Mammoth** for browser-side DOCX text extraction.
- **PDF.js** for selectable PDF text extraction.
- **Google Identity Services, Google Picker, and Drive API** for optional
  authenticated cloud-file selection and download.
- **Node's test runner via `tsx`** for the current automated test suite.
- **Git and GitHub** for version history and repository hosting.

## 6. Important implementation areas

| Area | Main files | Responsibility |
| --- | --- | --- |
| Main user flow and dashboard | `src/App.tsx`, `src/App.css`, `src/index.css` | Input, import actions, verification mode, summary cards, filters, sorting, responsive results and layout |
| CIN/LLPIN parser | `src/lib/parser.ts` | Normalization, format validation, CIN field decoding, warnings, suggestions, line numbers, and duplicate detection |
| FileSure integration | `src/lib/filesure.ts`, `src/lib/verification-api.ts`, `api/verify.ts`, `vite.config.ts` | Safe configuration, test-key requests, server-side API handling, and local API middleware |
| Response-to-row association | `src/lib/verification-results.ts` | Validate provider result structure and reliably associate results with requested identifiers |
| Document extraction | `src/lib/document-import.ts`, `src/lib/document-import-core.ts`, `src/lib/spreadsheet-import.ts`, `src/lib/docx-import.ts`, `src/lib/pdf-import.ts` | File-size/type checks, identifier candidate extraction, and format-specific text parsing |
| Google Drive | `src/lib/google-drive.ts` | Google scripts, OAuth token request, Picker setup, supported files, and browser-side download/export |
| CSV export | `src/lib/csv.ts` | Export filtered parser/provider results and protect spreadsheet consumers from formula-like cells |
| Tests and setup guidance | `tests/`, `README.md`, `package.json` | Regression coverage, project instructions, scripts, and environment-variable names |
| Visual references | `references/filesure/` | Screenshots and computed-style notes used during the FileSure-inspired UI refinements |

## 7. Validation and current status

The current automated test command is `npm test`. It covers:

- CIN/LLPIN parsing, normalization, error positions, suggestions, warnings,
  duplicates, batch handling, and representative ROC/state cases.
- FileSure data mapping, status handling, sandbox limitations, and protection
  against sending live keys.
- API configuration, request validation, maximum batch size, and HTTP method
  behavior.
- Provider response association and malformed/incomplete result handling.
- CSV output, provider fields, and formula-like input protection.
- Identifier candidate extraction, text import, and multi-sheet workbook
  extraction.

**Verification performed for this handoff:** `npm test` passed all **47 tests**
(47 passed, 0 failed).

The production build command is `npm run build`; it runs TypeScript checks for
the application and API and then creates the Vite production bundle. A prior
production build was run for this handoff and passed. Automated document tests
currently exercise candidate extraction, text import, and workbook extraction;
DOCX/PDF parsing and an actual Google Drive session are not covered end-to-end
by the automated suite. FileSure API tests use mocked provider responses. No
production deployment or production smoke test is confirmed by this handoff.

### Completed in the application

- [x] Local CIN/LLPIN format checking and CIN field decoding.
- [x] Specific errors, warnings, positions, and non-destructive suggestions.
- [x] Duplicate detection and paginated results.
- [x] Responsive dashboard, sortable columns, mobile sort sheet, and clickable
  summary filters.
- [x] FileSure test-key lookup flow and provider-result display.
- [x] CSV export.
- [x] Local document import for the listed formats.
- [x] Google Drive Picker/OAuth integration code.

### Still to resolve or verify before production

- [ ] **Google Drive end-to-end test:** prior attempts encountered Google OAuth
  Testing-mode access restrictions and then “The API developer key is invalid.”
  The code is present, but a successful real Drive import has not been
  confirmed. Check the Google Cloud project, enabled Picker/Drive APIs, API-key
  restrictions, authorized web origin, OAuth client ID, and test-user access.
- [ ] **Production deployment and smoke test:** configure Vercel, deploy, and
  verify the deployed UI and `/api/verify` endpoint on the production origin.
- [ ] **Production configuration review:** set `FILESURE_TEST_API_KEY` as a
  server-only Vercel environment variable. If Drive is being used, set the
  build-time `VITE_GOOGLE_API_KEY` and `VITE_GOOGLE_CLIENT_ID` values and
  authorize the deployed origin. These `VITE_` values are public client
  configuration, not secrets; never place the FileSure key in a `VITE_`
  variable or commit real credential values.
- [ ] **Provider scope decision:** keep test-only lookups unless an explicitly
  authorized, protected paid-lookup design is implemented.
- [ ] If OCR for image-only/scanned PDFs is required, select and implement an
  OCR approach; it is not part of the current feature set.

## 8. Suggested demo-video walkthrough

This sequence demonstrates the product without implying that format checks
prove legal existence or that sandbox results are complete registry searches.

1. **Introduce the purpose.** Explain that the app validates CIN/LLPIN
   structure locally and can optionally request FileSure records.
2. **Show the responsive dashboard.** Briefly show the desktop layout and a
   narrow/mobile viewport, including the fixed identity column, horizontal
   scrolling, and mobile result cards.
3. **Load the examples.** Use the built-in examples:
   - `U74999HR2015FTC056386`
   - `U74999HR2015FTC05638O`
   - `AAB-8737`
   - `L17110XX1973PLC019786`
   - `L17110MH2099PLC019786`
   - `L17110MH1973PLCO19786`
   - `AAA-1234`
4. **Run format validation.** Point out the valid/invalid counts, error
   positions, warnings, duplicate behavior, and the fact that suggested
   corrections are not applied automatically.
5. **Demonstrate dashboard controls.** Click summary cards to filter rows,
   switch back to all identifiers, scroll the results table, and apply a sort
   from a sortable heading (then show the mobile sort control if useful).
6. **Show a local import.** Select a small spreadsheet or text file containing
   sample IDs; explain that extraction happens in the browser and then uses the
   same parser.
7. **Optionally demonstrate FileSure.** If the test key is configured, verify
   a sandbox-allowed sample such as `AAB-8737` or
   `U74999HR2015FTC056386`. Show the returned record and explain that
   `sandbox_only` means “not in this test-key sandbox,” not “does not exist.”
8. **Export the results.** Export the filtered CSV and, if useful, open it to
   show parser and provider columns.
9. **Close with limitations and readiness.** State that live paid lookups are
   disabled, scanned-PDF OCR is unsupported, Google Drive still needs its
   project configuration fixed and verified, and production deployment has
   not yet been confirmed.

For a clean recording, use sample data, avoid showing API keys or personal
Google account details, and do not present a test-sandbox response as an
authoritative MCA or legal-status result.
