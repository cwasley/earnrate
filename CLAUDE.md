# earnrate

Rewards rules engine: given a merchant (plus optional amount and channel), pick the card that earns the most, from every card or the user's own, and explain why. Exposed as a CLI, a local MCP server, the hosted server at mcp.earnrate.dev and the website earnrate.dev.

The maintainer's full spec (data model, golden tests, milestones, competitive landscape) is `private/PROJECT_CONTEXT.md`, a separate private repo checked out inside this one and ignored by it. Read the relevant section before starting a milestone when it's there. This file is only the summary.

## Hard rules

- Never store or handle card numbers, CVVs, expiry dates or bank logins. Cards are product IDs only (`amex-gold`).
- No Plaid, no payments, no checkout automation, no browser extension in v1.
- Card earn rates live in data files with `last_verified` and `source_urls`. Never hardcode a rate in engine code. Facts shared across cards live in data too: memberships (names, the Costco fee and the stores that imply it, BofA tiers as a group) in `data/memberships.yaml`, issuer names and search words in `data/issuers.yaml`, travel sites as merchant `kind`, and "on"/"at" wording as category `preposition`. A category bought only on a website or app says so (`channel: online`, on `online_retail`): a purchase there counts as an online one unless the person says it's in store, and the answer says it assumed so.
- Don't invent rates. If a rule is ambiguous, leave a TODO and ask. Wrong rates are worse than missing ones.
- Matching and math are pure and deterministic. The LLM is only a cached, labeled fallback for merchant → category.
- Every recommendation states its matched rule, assumptions and confidence.
- Any picture earnrate makes to share or save follows the person's light or dark mode at the moment it's made (Collin, 2026-12-10).
- Cards are optional. No command, MCP tool or page may require the user to enter any: with no cards, answer from every card earnrate knows; with cards named for one answer (`--cards`, the MCP `cards` input), use only those; a saved wallet adds tracking. The hosted connector signs in once when it's added, to an anonymous wallet that may stay empty (Collin's call, 2026-10-31); the CLI, local MCP server and earnrate.dev need no sign-in. Spending is optional too (typical amounts, said so). A statement is read only on the person's device: by the CLI, or by earnrate.dev's `/statement` page, which can't send it anywhere (below). Never by the hosted server, a Claude or ChatGPT tool, or any page that can make a request.

## Tooling

- Node >= 24 runs `.ts` files directly (type stripping), so development has no build step. Use only erasable TS syntax: no `enum`, `namespace` or parameter properties. Import local files with the `.ts` extension.
- The npm package is built JS: Node won't strip types inside `node_modules`. It supports Node 22 and up (`engines`), and CI smoke-tests the packed package on Node 22, so don't use newer Node APIs in `src/` without raising both. `yarn build` (`tsconfig.build.json`) emits `dist/` with `.ts` imports rewritten, and `yarn smoke:pack` installs the packed tarball in a temp dir and runs `earnrate`, `earnrate mcp` and `earnrate-mcp`. Paths built from `import.meta.url` must resolve the same from `src/` and `dist/`.
- TypeScript is pinned to `~6.0` because typescript-eslint doesn't support 7.x yet.
- A new git worktree gets its dependencies from `sh scripts/worktree-setup.sh`: a symlink to the main checkout's `node_modules` when both `yarn.lock` files match (safe to rerun), otherwise it says to run it with `--install`. The link shares the main checkout's packages, so never `yarn add` or `yarn install` through it.
- `yarn validate` runs typecheck, lint, format check and tests. It gates every change: CI runs it on every PR, and "Shipping a change" says who also runs it locally.
- While iterating, `yarn check:fast` checks the files changed since `main`: incremental typecheck, cached lint and format check on them, and the tests that import them (every test after a `data/` edit). Its caches can miss a type-driven lint change, so the full `yarn validate` stays the gate.
- Tests use half the cores locally (`vitest.config.ts`); `EARNRATE_TEST_WORKERS` sets the count (CI keeps Vitest's default). Parallel agents run `EARNRATE_TEST_WORKERS=4 yarn validate:queued`: the same `yarn validate`, started once one of two shared slots is free (`scripts/validate-slot.ts`; a killed run's slot is reclaimed).
- `yarn earnrate <merchant> [amount]` runs the CLI (`src/cli/bin.ts`) against `$EARNRATE_WALLET` or `~/.earnrate/wallet.yaml`. CLI output is snapshot-tested against `wallet.example.yaml`, so a data or wording change shows up as a snapshot diff: review it, then `yarn vitest run -u`.
- The Claude merchant fallback is tested only with fake classifiers (`tests/llm.test.ts`). Never call the real API from tests.
- Shared wording and math live in one place: `src/engine/text.ts` (money, dates, period words, lists), `src/engine/compare.ts` (EPSILON, the "close to the best card" rule), `src/engine/offers.ts` (offer terms), `src/engine/memberships.ts`, and `EVERYDAY_PURCHASES` in `src/engine/cheat-sheet.ts`. Use them rather than formatting inline.
- Tests: vitest, in `tests/` (golden cases in `tests/golden/`) or next to the source as `*.test.ts`. `tests/catalog-cache.ts` parses `data/` once per test file and hands each `loadCatalog()` caller its own deep copy.
- `plugin/` is the Claude plugin (Claude Code and Cowork). Its `.mcp.json` connects to the hosted server at `https://mcp.earnrate.dev`; it installs and runs nothing locally. `.claude-plugin/marketplace.json` lets people install it from this repo. Check it with `claude plugin validate --strict ./plugin`. Its README must say everything the plugin runs, sends, stores or fetches. It must not tell anyone to install or add a server the plugin doesn't declare (no `npm install`, `.mcpb` or other local-server steps, and not even "add `https://mcp.earnrate.dev` as a custom connector"): the plugin directory refuses that text.

## Where the rest lives

Each area's rules sit in a `CLAUDE.md` in its folder, which Claude Code loads when a session reads or edits files there. Read the one for an area before changing it from somewhere else (a script, a test).

- `data/CLAUDE.md`: card verification, `source_urls`, evidence and offer quotes, `yarn check-sources`, data releases (`data/VERSION`, `CHANGELOG.md`, `changes.yaml` causes) and redeploying after them, `perks.yaml`, `listed` credits, `month_amounts`, rotating caps, repeat-bonus data, feature-gap TODOs.
- `src/engine/CLAUDE.md`: staying free of Node imports, ranking rules (spend milestones, credit lead, memberships, abroad), repeat-bonus eligibility, the typical month, wallet-change rules.
- `src/data/CLAUDE.md`: wallet file edits and `WalletStore`. `src/cli/CLAUDE.md` points to it and to `src/import/CLAUDE.md` (`earnrate import`, statement privacy).
- `src/schema/CLAUDE.md`: why a new card field breaks installed iPhone apps.
- `src/sources/CLAUDE.md`: the source checker (points to `data/CLAUDE.md`).
- `src/mcp/CLAUDE.md`: the MCP server, `strictInput`, stdio, and the tool and prompt lists in `mcpb/manifest.json` (also `mcpb/CLAUDE.md`). `chatgpt/CLAUDE.md`: the ChatGPT package.
- `site/CLAUDE.md`: earnrate.dev: what may leave the browser and its four exceptions (Apple Wallet form, usage counting, wallet sync, report links), `/statement`, `/rate`, `/sheet`, selector privacy, preview, service worker, card art.
- `scripts/CLAUDE.md`: the static pages (`scripts/build-pages.ts`, `scripts/pages/`): indexing, titles, `lastmod`, IndexNow, preview images, comparisons.
- `remote/CLAUDE.md`: the hosted server: sign-in, vaults, the synced-wallet API, logs and counts, rate limits, the live check. `monitor/CLAUDE.md`: the check dispatcher.
- `ios/CLAUDE.md`: how the iPhone app gets card data, the JavaScriptCore `URL` shim.
- `pass/CLAUDE.md`: the Apple Wallet pass signer at `pass.earnrate.dev`.

## Releasing

1. Run `yarn check:no-minus` (the no-minus sweeps over every card; `yarn validate` sweeps a named set). Bump `version` in `package.json`, both versions in `server.json` and the one in `mcpb/manifest.json` (tests keep them in step), commit and push. The plugin has its own version: it holds no earnrate code, only the hosted server's address, so bump `plugin/.claude-plugin/plugin.json` only when files under `plugin/` change. The plugin directory scans each push that changes it; with auto-publish on, a version that passes its checks goes live. The connector listing needs nothing for server changes, except a listing edit (reviewer-approved) when tool names change.
2. Create a GitHub release tagged `v<version>`. `.github/workflows/release.yml` validates, checks the tag, and runs `npm stage publish --provenance` through npm trusted publishing (no npm token in the repo), then builds `earnrate.mcpb` (the Claude Desktop one-click install, `yarn mcpb:pack`), smoke-tests it and attaches it to the release.
3. Collin approves the staged version on npmjs.com (Staged Packages) with 2FA. Nothing is live until then.
4. Once `npm view earnrate version` shows it, `gh workflow run registry.yml` updates the MCP registry entry, including the hosted server in `remotes` (`.github/workflows/registry.yml`: GitHub OIDC, no token). Fallback on the laptop: `mcp-publisher login github`, then `mcp-publisher publish`.
5. Redeploy the hosted server (`yarn remote:deploy`) and run `node scripts/live-check.ts`: it reports the version from `package.json` at build time (`list_wallet` says "Running earnrate <version>"), so until then it still names the previous release. The Claude plugin (`plugin/`) and the ChatGPT package (`chatgpt/`) keep their own versions.

A data release (any change under `data/`) also needs the site, the hosted server and the pass signer redeployed: see `data/CLAUDE.md`.

## Working agreement

- Start each milestone with a short plan and wait for an OK before large changes.
- Keep `private/PROJECT_CONTEXT.md` current: when a decision lands or research changes the plan, update it and add a changelog line.
- Write the golden tests (spec §8) before the engine logic.
- Flag any issuer terms page that contradicts the seed table (spec §7).
- Prefer work that widens the differentiation gaps (spec §14) over features competitors already have.

## Shipping a change (Collin, 2026-12-09)

Every PR pays the same fixed cost (checks, CI, a review), so pay it once per batch. No check is dropped: CI runs the full `yarn validate` on every PR, and nothing merges or deploys on red.

- Plan the ask as asked; offer extras (more states, surfaces, audits) with their cost. A small ask needs no plan-and-wait.
- Batch small asks for one area (iPhone, site, answers, data) into one agent and one PR, a commit per item. The orchestrator makes a one- or two-line edit itself.
- Small change (wording, layout, style or one card's data; one area; under ~150 lines; no ranking math, schema, wallet, sync, sign-in, privacy or MCP tool list): the agent runs the covering tests and `yarn check:fast`, plus `yarn ios:sim shoot` at default and largest text for an iPhone screen. Anything else also runs `yarn validate` once.
- A different agent checks each agent PR's diff, started when the PR opens so it runs beside CI.
- Several green PRs at once (Collin, 2026-12-11): when they touch different files, merge them one after another without bringing each up to date first (no `gh pr update-branch`, no second CI run). Main's own CI run after each merge checks the combination, so never deploy, release or cut a build from main until its latest run is green. PRs that touch the same files, or a data change beside code that reads that data, still go one at a time: merge, update the next, wait for CI.
- Once per build or release, not per merge: wide test, smoke run, rc and Desktop test (every npm version), `check:no-minus`, `SURFACES.md`, handoff. The new-user walk is for a feature merge.
- Surfaces may ship at different times (Collin, 2026-12-12): a feature goes out on whichever surface is ready, and none waits for another. Every gap is tagged the day it opens: a line in `SURFACES.md`'s parity list saying which surfaces are ahead and which are behind, removed when the last one has it. A fix to a wrong card pick, rate or dollar figure is not a feature: it still reaches the site, hosted server and pass that day. Other data fixes share a daily data release and deploy. Pure wording rides the next npm release.

## Test-and-fix rounds (Collin, 2026-12-07)

- Test wide once, before any fix: parallel testers, one lens each (a new user on a fresh install, the changed screens or answers, text sizes, Siri/widgets/pass, a function-level run of any rule that guesses from names). One merged findings list.
- The bar. A blocker is a crash, a wrong card or rate, a raw id or developer string, or a main path that doesn't work. Fix in this build: anything a person would plausibly hit at normal text sizes. Everything else goes to the backlog (the iPhone's text-size bar is in `ios/CLAUDE.md`).
- One fix round, then a 15-minute check of its diff by a different agent. After two rounds, stop and bring Collin what's left with a recommendation.
- Fixes are the smallest local change: no app-wide modifier or shared-layout change in a fix round. A fix that needs a growing list of special cases is a design question for Collin.
- Test each feature when it merges to a release branch (a new-user walk each time), not only the release at the end. Freeze before the final test: nothing new goes into a build on its test day without saying what it costs in hours.
- Say how long a stretch will take before starting it (from measured actuals, never an old proposal), and when it slips. Don't hold a deliverable on an unanswered question. Every background wait has a time limit. Run `date` before writing a time down.
