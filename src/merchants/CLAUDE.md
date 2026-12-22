# Merchant matching (`src/merchants/`)

- The Claude merchant fallback is tested only with fake classifiers (`tests/llm.test.ts`). Never call the real API from tests.
- `said.ts` reads the words typed with a store that change what's bought or where (`resolvePlace` only: statements, and map names with a kind, don't get it). It attaches `said`; `saidCheck` in `src/engine/recommend.ts` decides whether that leaves the pick unsure. Every other word leaves the answer exactly as it was, with no list of cities or services to keep.
