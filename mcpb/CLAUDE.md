# Claude Desktop bundle (`mcpb/`)

- `mcpb/manifest.json` describes the Claude Desktop bundle; its `tools` list must match the local server's tools (15; the hosted server adds 4 account tools for 19) and its `prompts` list the server's prompts (`PROMPTS` in `src/mcp/prompts.ts`, 4) (`yarn smoke:mcpb` checks the built bundle, `tests/mcp.test.ts` the manifest). Keep new MCP tools and prompts in it.
- Its version moves with `package.json` (root `CLAUDE.md`, Releasing).
