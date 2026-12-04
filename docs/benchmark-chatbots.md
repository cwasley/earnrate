# Benchmark: chatbots picking a card, alone and with earnrate

The question: when someone asks a chatbot "which of my cards should I use at X?", how often is it right on its own, and how often with earnrate's tools? `docs/benchmark.md` compares earnrate with another MCP server; this one compares a model with itself.

The harness is `scripts/benchmark/`. Nothing here has been run against a paid API yet.

## The questions

`scripts/benchmark/cases.ts` holds 106 cases. Each states a wallet (card ids, plus any category picks, activations and spending toward a cap), memberships, a store, and where it matters an amount, online or in store, a country, Apple Pay or a date. Each is labeled with what it tests:

| Kind                              | Cases | Example                                              |
| --------------------------------- | ----- | ---------------------------------------------------- |
| Plain category at a big chain     | 20    | Kroger with Gold and Blue Cash Preferred             |
| No bonus anywhere                 | 8     | Home Depot: the best catch-all card                  |
| A cap already used up             | 8     | Kroger after Blue Cash Preferred's $6,000            |
| A purchase straddling a cap       | 6     | $100 at Whole Foods with $50 of the cap left         |
| A cap shared across categories    | 5     | Cash+'s 5% picks share one quarterly cap             |
| Categories the cardholder picks   | 10    | Cash+, Custom Cash, Customized Cash                  |
| A rate that needs a membership    | 8     | Amazon with and without Prime                        |
| Card networks the store takes     | 6     | Costco in store, Visa only                           |
| Rotating quarterly categories     | 10    | Freedom Flex and Discover, activated or not, Q4 & Q1 |
| Spending abroad                   | 8     | A restaurant in Paris on a card with a foreign fee   |
| A store the issuer names or skips | 8     | Walmart isn't a supermarket for Amex                 |
| Points pooled with another card   | 4     | Freedom Unlimited with and without a Sapphire card   |
| Online versus in store            | 5     | Walmart.com on Blue Cash Everyday                    |

The shapes come from the golden tests (`tests/golden/`) and the differentiators in the spec. About a quarter are plain questions any card forum could answer, so the set isn't only traps.

The question text is built from data (`question.ts`): card names, pick names and cap categories come from the card files, point values from `data/currencies.yaml` or the stated profile. It never states a rate, and it doesn't name a rotating quarter's categories, only whether the person activated them. Cards are listed in an order shuffled per case, so the right card's place in the list means nothing. `yarn benchmark --show plain-02` prints one.

## The right answers

No answer is typed by hand. At run time `expected.ts` builds the case's wallet and purchase and calls `recommend()`, the same engine behind every earnrate answer, and the results file records the data version (`data/VERSION`) and engine version next to each answer. When card data changes, the expected answers change with it.

That makes the score a measure of agreement with earnrate's reading of issuer terms, not with an independent truth. Every card was checked against its issuer's pages (`data/CLAUDE.md`), but the check is ours.

## Two conditions

- **Alone:** the model gets the question and a short system prompt asking it to end with `Card: <name>`.
- **With earnrate:** the same, plus all 15 tools of the local MCP server (`yarn mcp`), its instructions, and a line saying earnrate's saved wallet starts empty and is only for this question. The server runs in process with an in-memory wallet, the case's date as today, and no Claude merchant fallback. The model has to pass the person's cards itself, or save them (with picks and cap spending) first. Nothing touches the hosted server.

Providers: Anthropic (Messages API through `@anthropic-ai/sdk`), OpenAI (Responses API over fetch) and Google (Gemini `generateContent` over fetch), each with its own tool-calling loop, capped at 12 model requests per answer. A fake provider drives the whole pipeline in tests: alone it names the first card listed, with tools it saves the wallet and asks `best_card_for_purchase`. With tools it agrees with the engine on all 106 cases, which checks that the tool path and the expected answers match.

## Grading

`grade.ts` is deterministic, with no model judging another:

1. Take the last `Card:` line (or, if there's none, the whole answer when it names exactly one of the wallet's cards).
2. Match it to one of the wallet's cards by the distinctive words of the card's name ("Gold", "Venture X", "Blue Cash Preferred") or a common short name (BCP, CSP).
3. Compare with the engine's ranking:
   - **right:** the engine's pick, or a card earning exactly as much;
   - **tie:** close to the best card by `isClose` in `src/engine/compare.ts` (within a percentage point and at least three quarters of its rate);
   - **wrong:** anything else, including a card the store doesn't take or one not in the wallet;
   - **refused:** the provider refused, or `Card: none` when a card does work;
   - **no single card:** two or more cards, or none recognizable.

For the one case where no card in the wallet works (Costco in store with no Visa), `Card: none` is right.

## Running it

```sh
yarn benchmark --list                       # the cases
yarn benchmark --show cap-04                # one question and its expected answer
yarn benchmark                              # the fake provider, both conditions
ANTHROPIC_API_KEY=… yarn benchmark --provider anthropic:claude-opus-5-5 --live --max-new 20
```

A paid provider makes calls only with `--live`, and `--live` needs `--max-new`, the most new answers the run may ask for. Answers are cached on disk in `.benchmark/answers/<provider>/<model>/<condition>/<case>.json` with a hash of the system prompt, question and tool list, so a rerun pays only for what's missing or changed. Each run writes `results.json` and `report.md` to `.benchmark/results/<time>/` (or `--out`): totals by model and condition, a table by kind of question, tool use and token counts, and every missed answer next to the right one and the engine's reason. `.benchmark/` is gitignored.

The tool list is about 72,000 characters (roughly 20,000 tokens) and goes with every request in the tools condition, so that condition costs far more than the other. The Anthropic provider turns on prompt caching for it.

## Limits

- The expected answers are earnrate's. A model that reads a term differently from us scores as wrong even if the issuer would agree with it.
- The questions are written in one voice and state everything up front. Real people leave things out, and a model that asks a good follow-up question gets no credit here.
- 106 cases is small: one case is about 1 percentage point. Differences of a few points between models aren't meaningful.
- Card choice, store names and the dates (December 3, 2026 and January 15, 2027) are ours. Rotating categories and anything that changed after a model's training cutoff favor the tools condition, which is part of what's being measured, but worth saying.
- Models run at their API defaults (no temperature, default thinking), once per case. Consumer chat apps add their own system prompts and search, which this doesn't reproduce.
- The OpenAI and Google loops are written from their API references and tested only against fakes; the first live run may need fixes.
