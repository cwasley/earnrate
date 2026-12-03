# MCP server (`src/mcp/`)

- `yarn mcp` runs the MCP server (`src/mcp/bin.ts`, stdio; never write to stdout there). `tests/mcp.test.ts` drives it with an in-process client plus one real stdio round trip. Register every tool that takes parameters with `strictInput` (`src/mcp/inputs.ts`), so a parameter it doesn't take is refused by name instead of dropped.
- `mcpb/manifest.json` describes the Claude Desktop bundle; its `tools` list must match the local server's tools (15; the hosted server adds 4 account tools for 19) and its `prompts` list the server's prompts (`PROMPTS` in `src/mcp/prompts.ts`, 4) (`yarn smoke:mcpb` checks the built bundle, `tests/mcp.test.ts` the manifest). Keep new MCP tools and prompts in it.
- The hosted server (`remote/`) serves this same `createEarnrateServer`, and its import graph must stay free of Node imports (import the `Catalog` type from `src/schema/catalog.ts`, not `src/data/load.ts`). Its synced-wallet API runs the tools' own handlers from `src/mcp/wallet-api.ts`. See `remote/CLAUDE.md`.
- The Claude plugin rules are in the root `CLAUDE.md`, and the ChatGPT package (whose tests follow the tool list) in `chatgpt/CLAUDE.md`.
