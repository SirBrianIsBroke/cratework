# Security notes

Cratework is a local reference app with fictional catalog data. Do not upload confidential client, customer, or employee files to this demo.

## Included boundaries

- Parameterized SQL and strict request schemas.
- Bounded uploads, CSV record limits, header validation, and strict UTF-8 decoding.
- Session-scoped catalog data, deliveries, previews, and receipts.
- Random 256-bit HttpOnly, SameSite=Strict cookies; Secure when `PUBLIC_ORIGIN` uses HTTPS.
- Same-origin mutation checks, Fetch Metadata rejection for cross-site requests, and content-type checks.
- Request throttling and a 50-delivery cap per workspace.
- Optimistic catalog and mapping versions, atomic writes, and conditional undo.
- API responses are no-store; responses use nosniff, frame denial, and same-origin referrer policy.

Uploaded filenames are display labels, not disk paths. Parsed CSV values remain data; they are not evaluated or inserted as raw HTML. Source records and receipts are stored in the local database and should be treated as private. Database files, dependencies, generated builds, and verification artifacts are excluded from Git.

## Before public use

Add real authentication, account recovery, and an explicit retention/deletion policy. An anonymous cookie does not establish a user's identity. Limits are per workspace or IP, not protection against coordinated abuse or unbounded creation of new anonymous workspaces.

Use TLS through a reverse proxy and configure the exact `PUBLIC_ORIGIN`. Review proxy trust and rate-limit identity rather than trusting arbitrary forwarded headers. Add storage quotas, monitoring, backups, and restoration tests. The synchronous parser and SQLite store are appropriate for this bounded local demo, not an unbounded ingestion service.

CSV formula text is not executed here. If spreadsheet export is added, protect against formula injection at that export boundary. Do not assume a string is safe for a spreadsheet just because it was safe to render in React.

For sensitive reports, use the contact link on [Brian's portfolio](https://www.brianbuitrago.com/) instead of posting exploit details in a public issue.
