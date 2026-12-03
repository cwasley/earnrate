# Source checker (`src/sources/`)

- `src/sources/` is the checker; it commits only hashes of issuer text. A local `--update` also saves the earning lines' wording to the gitignored `.sources-cache.json`, so the next local run shows which lines disappeared, not just how many.
- What the checker enforces (quote lengths, hidden and collapsed text, `in_popup`/`in_collapsed`, offer quotes, the Monday and Thursday runs, `--update`, the lock) is in `data/CLAUDE.md`: read it before changing the checker.
