# Statement import (`src/import/`)

- `earnrate import` (`src/cli/import.ts`, `src/import/`) reads Amex and Chase activity CSVs. Don't add PDF statement parsing: Chase PDFs carry the full card number. Never copy a real statement into the repo, tests or fixtures; `tests/import.test.ts` uses synthetic CSVs, and its privacy test checks that only cap totals and hashes are written.
- earnrate.dev's `/statement` page reads the same CSVs with this code, in the browser only; its rules (no request, no storage write, the content security policy) are in `site/CLAUDE.md`. The root `CLAUDE.md`'s hard rule on statements applies to both.
