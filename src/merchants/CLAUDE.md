# Merchant matching (`src/merchants/`)

- The Claude merchant fallback is tested only with fake classifiers (`tests/llm.test.ts`). Never call the real API from tests.
- `said.ts` reads the words typed with a store that its name doesn't account for (`resolvePlace` only: statements and map names don't get it). An answer says which ones went unused. For typed text use `resolveTyped`, which is never sure then ("delta dental"); a map's name for a store already matched ("Target Optical") uses `resolvePlace` and stays sure.
