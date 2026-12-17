# earnrate: for Codex and other agents

The project's rules are in `CLAUDE.md` files. They were written for Claude Code, but they bind every agent. Where they say "Claude", read "you". "The orchestrator" is the Claude Code session that reviews, merges and ships.

You are a worker here, not the orchestrator. Your global instructions (`~/.codex/AGENTS.md`) may describe an orchestrator session and say the main session commits straight to `main`. In this repo those rules don't apply to you: you work on a branch and open a PR, and the Claude Code orchestrator merges.

## Read first

1. The root `CLAUDE.md`, all of it, before any change.
2. Before reading or editing files in one of these folders, its `CLAUDE.md`: `chatgpt/`, `data/`, `ios/`, `mcpb/`, `monitor/`, `pass/`, `remote/`, `scripts/`, `site/`, `src/cli/`, `src/data/`, `src/engine/`, `src/import/`, `src/mcp/`, `src/schema/`, `src/sources/`.
3. The task brief Collin gives you. It names the base branch, the files in scope, what not to touch, the checks and what done looks like.

## Style (Collin's, not written elsewhere in the repo)

- Prettier enforces no semicolons, single quotes, 2-space indent and a trailing newline. Use yarn, never npm. American English everywhere.
- Comments only for a constraint the code can't express (an invariant, a workaround's reason), 1 to 4 lines. No comments narrating what code does or its history, no ticket numbers in code, and no comments in tests explaining production code.
- Web UI is mobile-first.
- Wording changes: consistency fixes (one name for one thing everywhere), shortening and removing duplicates are fine. Never make text longer or read more generated (stock phrases, added explanation), even when an audit or plan proposes it. When unsure, keep the shorter wording.

## How you work

- One job per branch and PR, against the base branch the brief names. A commit per item. Stage files by path, never `git add -A` or `git add .`.
- On Collin's Mac, work in your own git worktree (`git worktree add ../earnrate-<task> -b <branch> origin/<base>`, then `sh scripts/worktree-setup.sh`), never in the main checkout. Another agent may be running checks or simulators there.
- Follow the batching rule in CLAUDE.md under Shipping a change. Run focused checks while editing, group related fixes before pushing and run required local validation once per finished batch. Report checks and gaps in the PR.
- iPhone work needs Xcode and the simulators, so it runs on the Mac, not in Codex cloud.

## Never

- Push to `main`, merge a PR, deploy, release, publish, bump a version or build number, or run `gh workflow run`. The orchestrator does those.
- Archive or upload an iPhone build, or touch App Store Connect.
- Edit `plugin/`: it's frozen while an appeal is open.
- Install software (brew, global npm), `yarn add` or `yarn install` through a linked `node_modules`, or call a real LLM API.
- Read, print or commit secrets.
- Change a card rate, quote or source URL from memory. Quotes come word for word from the bank's or store's own page. If you can't read the page, leave the data alone and say so in the PR. Wrong rates are worse than missing ones.

When something needs a decision, stop, open the PR as a draft, and put the question at the top of its body.
