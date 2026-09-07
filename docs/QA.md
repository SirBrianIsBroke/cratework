# Verification notes

Checked September 7, 2026, on Node.js 25.5.0 locally. CI runs Node.js 22.

- 25 automated tests across CSV parsing, import transactions, and the HTTP boundary.
- Full verification includes a reproducible import proof and a compiled-server smoke check that serves the built page, applies a delivery, and undoes it.
- Database fault injection confirms that a failure after earlier row writes rolls back the catalog changes and receipt together.
- Browser: clean sample, row preview, apply, receipt replay, editable catalog, newer-edit conflict on undo, and persisted state across reloads.
- Mobile viewport at 390 × 844: actual CSV file-picker upload, unfamiliar-header mapping, re-review, apply, and successful undo. Tested invalid numeric input inside the editor modal before saving a valid newer edit.
- Narrow layout at 320 × 740: no horizontal page overflow. Tables intentionally scroll inside their own labeled regions; mobile form controls use 16px or larger text.
- Screenshots are from the running app. Catalog records, supplier files, and all demonstrated changes are synthetic.

Responsive viewport testing is not physical iPhone/Safari certification. Browser flows were checked manually through the connected browser; CI runs the domain/API tests and compiled smoke check, not a full cross-browser end-to-end suite. No external supplier system, production customer data, or large-scale throughput claim is involved.
