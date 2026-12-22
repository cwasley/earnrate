# Merchant matching (`src/merchants/`)

- The Claude merchant fallback is tested only with fake classifiers (`tests/llm.test.ts`). Never call the real API from tests.
- `said.ts` reads the words typed with a store that change what's bought or where (`resolvePlace` only: statements, and map names with a kind, don't get it): a gift card (`giftCard`), a kind of thing the store sells ("groceries at target" is Target), and a store a card's terms place inside its own (`inside`). Every other word leaves the answer exactly as it was, with no list of cities or services to keep. Billing through another company, pharmacy counters, meals at a hotel or department store and other stores inside stores were tried and left out: too few terms say what they earn.
