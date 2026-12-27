# earnrate

Rewards rules engine: given a merchant (plus optional amount and channel), pick the card that earns the most, from every card or the user's own, and explain why. Exposed as a CLI, a local MCP server, the hosted server at mcp.earnrate.dev and the website earnrate.dev. The iPhone and Apple Watch apps use this engine and data from a private repo of their own. What the site serves to them is here (`site/CLAUDE.md`, What the iPhone app reads).

The maintainer's full spec (data model, golden tests, milestones, competitive landscape) is `private/PROJECT_CONTEXT.md`, a separate private repo checked out inside this one and ignored by it. Read the relevant section before starting a milestone when it's there. This file is only the summary.

## Hard rules

- Nothing from the app's repo goes in this one: no app code, screenshots or test cases, and no word about an app feature that isn't released yet, in a file, branch name, commit, PR or issue. Whatever is pushed here is public and MIT for good.
- Never store or handle card numbers, CVVs, expiry dates or bank logins. Cards are product IDs only (`amex-gold`).
- No Plaid, no payments, no checkout automation, no browser extension in v1.
- Card earn rates live in data files with `last_verified` and `source_urls`. Never hardcode a rate in engine code. Facts shared across cards live in data too (see `data/CLAUDE.md`).
- A category bought only on a website or app says so (`channel: online`): a purchase there counts as online unless the person says it's in store, and the answer says it assumed so.
- Don't invent rates. If a rule is ambiguous, leave a TODO and ask. Wrong rates are worse than missing ones.
- Matching and math are pure and deterministic. The LLM is only a cached, labeled fallback for merchant → category.
- Every recommendation states its matched rule, assumptions and confidence. The Apple Watch app is the one exception. It still never shows a wrong card or rate.
- Any picture earnrate makes to share or save follows the person's light or dark mode at the moment it's made (Collin, 2026-12-10).
- Cards are optional. No command, MCP tool or page may require the user to enter any: with no cards, answer from every card earnrate knows; with cards named for one answer (`--cards`, the MCP `cards` input), use only those; a saved wallet adds tracking. The hosted connector signs in once when it's added, to an anonymous wallet that may stay empty (Collin's call, 2026-10-31); the CLI, local MCP server and earnrate.dev need no sign-in. Spending is optional too (typical amounts, said so). A statement is read only on the person's device: by the CLI, or by earnrate.dev's `/statement` page, which can't send it anywhere (below). Never by the hosted server, a Claude or ChatGPT tool, or any page that can make a request.

## Tooling

- Node >= 24 runs `.ts` files directly (type stripping), so development has no build step. Use only erasable TS syntax: no `enum`, `namespace` or parameter properties. Import local files with the `.ts` extension.
- The npm package is built JS: Node won't strip types inside `node_modules`. It supports Node 22 and up (`engines`), and CI smoke-tests the packed package on Node 22, so don't use newer Node APIs in `src/` without raising both. `yarn build` (`tsconfig.build.json`) emits `dist/` with `.ts` imports rewritten, and `yarn smoke:pack` installs the packed tarball in a temp dir and runs `earnrate`, `earnrate mcp` and `earnrate-mcp`. Paths built from `import.meta.url` must resolve the same from `src/` and `dist/`.
- TypeScript is pinned to `~6.0` because typescript-eslint doesn't support 7.x yet.
- A new git worktree gets its dependencies from `sh scripts/worktree-setup.sh`: a symlink to the main checkout's `node_modules` and copies of its typecheck caches (`.check-fast/*.tsbuildinfo`) when both `yarn.lock` files match (safe to rerun), otherwise it says to run it with `--install`. The link shares the main checkout's packages, so never `yarn add` or `yarn install` through it.
- `yarn validate` runs typecheck, lint and format check side by side (`scripts/static-checks.ts`: incremental typecheck and cached format check, kept per checkout in `.check-fast/`; lint has no cache), then tests. It gates every change: CI runs it on every PR, and "Shipping a change" says who also runs it locally.
- While iterating, `yarn check:fast` checks the files changed since `main`: incremental typecheck, cached lint and format check on them, and the tests that import them (every test after a `data/` edit). Its caches can miss a type-driven lint change, so the full `yarn validate` stays the gate.
- Tests use half the cores locally (`vitest.config.ts`); `EARNRATE_TEST_WORKERS` sets the count (CI keeps Vitest's default). Parallel agents run `EARNRATE_TEST_WORKERS=4 yarn validate:queued`: the same `yarn validate`, started once one of two shared slots is free (`scripts/validate-slot.ts`; a killed run's slot is reclaimed). Agents share one scratchpad folder, so an agent that saves a check's output names the log for its worktree (`validate-$(basename "$PWD").log`), never a fixed name: two runs writing one file read each other's results.
- Tests: vitest, in `tests/` (golden cases in `tests/golden/`) or next to the source as `*.test.ts`. `tests/catalog-cache.ts` parses `data/` once per test file and hands each `loadCatalog()` caller its own deep copy.
- `plugin/` is the Claude plugin (Claude Code and Cowork). Its `.mcp.json` connects to the hosted server at `https://mcp.earnrate.dev`; it installs and runs nothing locally. `.claude-plugin/marketplace.json` lets people install it from this repo. Check it with `claude plugin validate --strict ./plugin`. Its README must say everything the plugin runs, sends, stores or fetches. It must not tell anyone to install or add a server the plugin doesn't declare (no `npm install`, `.mcpb` or other local-server steps, and not even "add `https://mcp.earnrate.dev` as a custom connector"): the plugin directory refuses that text.

## Where the rest lives

Each area's rules sit in a `CLAUDE.md` in its folder, which Claude Code loads when a session reads or edits files there. Read the one for an area before changing it from somewhere else (a script, a test).

- `data/CLAUDE.md`: card verification, `yarn check-sources`, data releases and field rules.
- `src/engine/CLAUDE.md`: Node-free engine, shared wording and math, ranking and wallet rules.
- `src/data/CLAUDE.md`: wallet file edits and `WalletStore`. `src/cli/CLAUDE.md`: CLI and snapshots, with a pointer to `src/import/CLAUDE.md` (`earnrate import`, statement privacy).
- `src/merchants/CLAUDE.md`: Claude merchant fallback tests.
- `src/schema/CLAUDE.md`: why a new card field breaks installed iPhone apps.
- `src/sources/CLAUDE.md`: the source checker (points to `data/CLAUDE.md`).
- `src/mcp/CLAUDE.md`: the MCP server, `strictInput`, stdio, and the tool and prompt lists in `mcpb/manifest.json` (also `mcpb/CLAUDE.md`). `chatgpt/CLAUDE.md`: the ChatGPT package.
- `site/CLAUDE.md`: browser privacy, site features, service worker and what the iPhone app reads from the site.
- `scripts/CLAUDE.md`: static pages, previews, releasing and deploying.
- `remote/CLAUDE.md`: hosted server and live check. `monitor/CLAUDE.md`: check dispatcher.
- `pass/CLAUDE.md`: the Apple Wallet pass signer at `pass.earnrate.dev`.

## Releasing

The steps are in `scripts/CLAUDE.md` (Releasing): `yarn check:no-minus`, the version in four files, the commit's Mac bundle run green, a GitHub release that stages the npm package for Collin's 2FA approval, the registry workflow, then `yarn deploy remote`. Nothing is live until he approves. A data release (any change under `data/`) also needs the site, the hosted server and the pass signer redeployed: see `data/CLAUDE.md`.

## Working agreement

- Open work lives in one list, `private/OPEN.md`: add a line when something is found and not fixed right away, delete it when it ships. Never a public issue. App work is in the private app repo's issues.
- Start each milestone with a short plan and wait for an OK before large changes.
- Keep `private/PROJECT_CONTEXT.md` current: when a decision lands or research changes the plan, update it and add a changelog line.
- Write the golden tests (spec §8) before the engine logic.
- Flag any issuer terms page that contradicts the seed table (spec §7).
- Prefer work that widens the differentiation gaps (spec §14) over features competitors already have.

## Shipping a change (Collin, 2026-12-09)

Every PR pays the same fixed cost (checks, CI, a review), so pay it once per batch. No check is dropped: CI runs the full `yarn validate` on every PR, and nothing merges or deploys on red.

- Plan the ask as asked; offer extras (more states, surfaces, audits) with their cost. A small ask needs no plan-and-wait.
- Batch related changes and review fixes in one area into one job and PR. Commit per item, and push the reviewed batch together. The orchestrator handles one- or two-line edits.
- Run focused tests while editing. Run the local checks below once on the finished batch. Skip full runs between small edits, including broad `check:fast` runs. Reuse passing results for the same tree. If a gate fails, fix and retest the cause before repeating the affected gate. Keep full CI on the final PR revision.
- Build light, test per version (Collin, 2026-12-16). While building, a batch runs only the tests that cover what it touches, then `yarn check:fast` once when it's finished. CI's full `yarn validate` on every PR is the gate. Agents don't run a local `yarn validate` or a new-user walk per task or per PR: those happen in the version round below.
- A different agent checks each agent PR's diff, started when the PR opens so it runs beside CI.
- Several green PRs at once (Collin, 2026-12-11): when they touch different files, merge them one after another without bringing each up to date first (no `gh pr update-branch`, no second CI run). Main's own CI run after each merge checks the combination, so never release or cut a build from main until its latest run is green, and never deploy until `yarn deploy` accepts it: main's run green, or the last merged PR's when it tested exactly main's code (`--wait` waits for either; a red main always refuses). PRs that touch the same files, or a data change beside code that reads that data, still go one at a time: merge, update the next, wait for CI.
- npm goes out about once a month, sooner only for a wrong answer, and never holds up the app or the site (Collin, 2026-12-25). Once per npm version, when it's feature-complete: `yarn validate`, wide test, the new-user walk, a Desktop test of the hosted connector (an rc of the extension only when something in it changed that the connector doesn't share), `check:no-minus`, `SURFACES.md` (in `~/Desktop/earnrate_review/`), handoff. Then one fix round (see Test-and-fix rounds).
- Surfaces may ship at different times (Collin, 2026-12-12): a feature goes out on whichever surface is ready, and none waits for another. Every gap is tagged the day it opens: a line in `SURFACES.md`'s parity list saying which surfaces are ahead and which are behind, removed when the last one has it. A fix to a wrong card pick, rate or dollar figure is not a feature: it still reaches the site, hosted server and pass that day. Other data fixes share a daily data release and deploy. Pure wording rides the next npm release.

## Test-and-fix rounds (Collin, 2026-12-07)

- Test wide once, before any fix: parallel testers, one lens each (a new user on a fresh install, the changed screens or answers, text sizes, the pass, a function-level run of any rule that guesses from names). One merged findings list.
- The bar. A blocker is a crash, a wrong card or rate, a raw id or developer string, or a main path that doesn't work. Fix in this build: anything a person would plausibly hit at normal text sizes. Everything else goes to the backlog.
- One fix round, then a 15-minute check of its diff by a different agent. After two rounds, stop and bring Collin what's left with a recommendation.
- Fixes are the smallest local change: no app-wide modifier or shared-layout change in a fix round. A fix that needs a growing list of special cases is a design question for Collin.
- Test each feature when it merges to a release branch (a new-user walk each time), not only the release at the end. Freeze before the final test: nothing new goes into a build on its test day without saying what it costs in hours.
- Say how long a stretch will take before starting it (from measured actuals, never an old proposal), and when it slips. Don't hold a deliverable on an unanswered question. Every background wait has a time limit. Run `date` before writing a time down.
