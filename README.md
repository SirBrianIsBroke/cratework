# Cratework

[![Verify](https://github.com/SirBrianIsBroke/cratework/actions/workflows/ci.yml/badge.svg)](https://github.com/SirBrianIsBroke/cratework/actions/workflows/ci.yml)

**Good records. Clean imports.**

A supplier sends a CSV. Half the columns have different names, one price is written as “twenty-five,” and two records claim the same SKU. Just another delivery.

Cratework is a full stack import studio for a fictional record shop. It stages a file, maps the source columns, previews every row against the current catalog, and applies the accepted delivery in one database transaction. If an import needs to be undone, it checks for newer edits first. An old delivery does not get to erase somebody else's work.

Part of **SIRBRIANS FORGE**. Started September 2026. New public reference code, not a repackaged client project.

![Cratework import studio](docs/cratework-desktop.jpg)

## Run it

Node.js **22.18 or newer** and npm. No API keys, Docker, or external database needed.

```sh
npm ci
npm run dev
```

Open **http://127.0.0.1:5180**. The Fastify API runs on **3011**; Vite proxies `/api` requests. Data persists in `data/cratework.db` using Node's built-in SQLite API. Some Node releases print an experimental SQLite warning.

```sh
npm run verify
```

The verification gate checks formatting, lint, **25 tests**, a reproducible import proof, TypeScript, the production build, and a compiled-app smoke test. The proof writes `artifacts/import-proof.json`.

For the compiled app, stop the dev server first:

```sh
npm run build
npm start
```

Open **http://127.0.0.1:3011**.

## Take a delivery through the desk

1. **Try a clean delivery.** Six source rows become three additions, two updates, and one unchanged record in a fresh workspace.
2. Check the column mapping and before-and-after values. At this point, the catalog has not changed.
3. **Apply this delivery.** The five actual changes and the receipt commit together.
4. **Replay apply request.** Same receipt. Same catalog revision. No duplicated work.
5. **Undo this import.** Previous values return and newly created records disappear, provided none of the affected records has a newer edit.
6. For the less polite version, try the messy delivery. Five rows are invalid; none of the six rows can be applied until the source is corrected and uploaded again.

To exercise the guard, apply a clean delivery, edit `QR-001` in the catalog, then try undo. The whole reversal is refused. Edits to unrelated records, including rows the import left unchanged, do not prevent undo.

The included `tests/fixtures/supplier.csv` has an unfamiliar `Supplier Ref` header. Upload it through **browse files**, map it to SKU, and run the review again. It exercises the actual file-upload path instead of the built-in sample shortcut.

![The review and receipt](docs/cratework-review.jpg)

## What the project demonstrates

- CSV parsing with quoted commas, escaped quotes, BOM handling, CRLF support, and explicit size limits.
- Source-column mapping without guessing what an unfamiliar header means.
- Row-level validation with actionable errors; duplicate SKUs block **all** occurrences, including case variants.
- Integer-cent price storage without floating-point rounding or permissive numeric coercion.
- Before-and-after previews tied to a catalog revision and a versioned mapping.
- Atomic catalog changes, version updates, and durable receipts.
- Replay-safe apply and undo operations across server restarts.
- Conflict-safe undo that checks every affected record before restoring anything.
- Workspace-scoped data and receipts behind an opaque HttpOnly session cookie.
- A responsive React interface with keyboard tabs, native modal focus containment, and mobile-sized form controls.

## The important mechanics

**A preview is not permission to write.** It records the catalog revision, mapping version, and a fresh preview token. Applying requires that exact token and an unchanged catalog revision. A stale preview returns `409` and must be reviewed again. Mapping changes also invalidate the earlier token.

**The write is one unit.** `BEGIN IMMEDIATE` serializes the write transaction. Changed catalog rows, workspace revision, receipt, and undo snapshots commit together. A test injects a failure after earlier rows have been written and verifies that the entire operation rolls back. [SQLite transaction semantics](https://www.sqlite.org/lang_transaction.html).

**Undo is conditional, not blind.** Each actual change remembers its earlier value and the version written by the import. Undo checks every affected row against that version before touching any of them. It uses a new revision when restoring data, so a previous import cannot mistake restored values for its own untouched output.

**Retry identity is the preview token.** Repeating an applied request with its original token returns the persisted receipt. Undo uses the receipt ID and records its completion. Uploading the same file twice creates two separate staged deliveries; the SHA-256 hash is a provenance fingerprint, not a global deduplication rule. A file whose contents already match the catalog becomes a no-op delivery without rewriting those records.

## File contract

Use comma-separated UTF-8 CSV with a header row. Maximum **256 KB**, **500 data rows**, **20 unique columns**, and **12,000 characters per parsed record**. Required fields are SKU, artist, title, price, and stock. Extra columns can remain unmapped.

SKUs are normalized to uppercase and accept 2–24 letters, digits, or hyphens, starting with a letter or digit. Artist and title accept 1–80 characters without control characters. Prices are plain USD values from `0` through `9999.99`, with up to two decimal places. Stock is an integer from `0` through `9999`.

Review row numbers refer to logical CSV records, including the header, not physical line numbers. Structural CSV errors reject the file; row-value errors produce a blocked preview. Cratework never silently skips invalid rows. Fix source values in the original CSV and upload again; this version does not include inline source-cell editing.

The parser is [`csv-parse`](https://csv.js.org/parse/options/). Imported strings are data, not executable expressions. React escapes them when rendering. There is no spreadsheet-formula execution and no CSV export feature; a future export must add spreadsheet-formula defenses.

## API

Start with `GET /api/state` to receive the anonymous workspace cookie. JSON mutations use `Content-Type: application/json`; file uploads use raw CSV bytes and `Content-Type: text/csv`.

| Route                           | Purpose                                                           |
| ------------------------------- | ----------------------------------------------------------------- |
| `GET /api/health`               | Service health                                                    |
| `GET /api/state?batchId=<uuid>` | This workspace's catalog, history, and selected delivery          |
| `POST /api/imports`             | Stage CSV bytes; `X-File-Name` carries a URI-encoded display name |
| `POST /api/samples`             | Stage a fictional `clean` or `messy` delivery                     |
| `POST /api/imports/:id/preview` | Review `{mapping, version}` against current data                  |
| `POST /api/imports/:id/commit`  | Apply `{previewToken}` or return the existing receipt             |
| `POST /api/imports/:id/undo`    | Undo using `{receiptId}` if every affected version still matches  |
| `POST /api/catalog/:sku`        | Edit `{price, stock, version}` with optimistic concurrency        |

Each mapping field contains a zero-based column index or `null`. Reused source indexes are rejected. Invalid request schemas return `400`, invalid row values `422`, conflicts `409`, and foreign or missing deliveries `404`.

## Scope and limits

This is a single-host reference app, not a hosted importer for confidential business data. Every new anonymous workspace starts with four fictional records. Regular tabs share the cookie; a private browser session gets a separate catalog. Losing the seven-day cookie means losing access to that workspace. There are no user accounts or workspace-recovery flow.

Imports and receipts persist in SQLite. The service stores parsed source rows and their fingerprint; it does not write uploaded files to executable or publicly served paths. Filenames are display metadata, never filesystem destinations. The demo caps each workspace at 50 deliveries. There is no retention job, storage quota across all visitors, background worker, streaming-million-row ingestion, or distributed deployment claim. CSV parsing and SQLite calls are synchronous and intentionally bounded for this demo.

All catalog changes conservatively invalidate staged previews. Undo is narrower: only newer edits to affected rows block reversal. That is a deliberate safety tradeoff, not an automatic merge algorithm.

The browser polls every six seconds and refreshes on focus. It does not queue offline writes. A failed request can be refreshed to recover the latest persisted state. Apply and undo retries are durable; file uploads are not deduplicated.

Configuration: `DB_PATH` defaults to `data/cratework.db`, `PORT` to `3011`, and `PUBLIC_ORIGIN` configures the exact allowed mutation origin. An HTTPS origin enables Secure cookies. The server binds to `127.0.0.1`; a public deployment needs TLS, authenticated identities, retention, backups, abuse controls, and a reviewed proxy setup. See [SECURITY.md](SECURITY.md).

## Small-screen view

<img src="docs/cratework-mobile.jpg" width="390" alt="Cratework import desk on a narrow phone viewport">

Tables keep their column relationships and scroll horizontally inside their own regions on smaller screens. [QA notes](docs/QA.md) distinguish browser viewport checks from physical-device testing.

Built by [Brian Buitrago](https://www.brianbuitrago.com/).
