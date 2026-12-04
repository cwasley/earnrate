import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client'
import { createMcpHandler } from '@modelcontextprotocol/server'
import { JsonWalletStore, type JsonBackend } from '../../src/data/store.ts'
import { createEarnrateServer } from '../../src/mcp/server.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

export type ToolSpec = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export type ToolResult = {
  text: string
  structured: unknown
  isError: boolean
}

// earnrate's local MCP tools, as a provider's tool loop sees them.
export type Toolbox = {
  instructions: string | null
  tools: ToolSpec[]
  call(name: string, args: unknown): Promise<ToolResult>
  close(): Promise<void>
}

function memoryBackend(): JsonBackend {
  let text: string | null = null
  return {
    read: () => Promise.resolve(text),
    write: (next) => {
      text = next
      return Promise.resolve()
    },
    remove: () => {
      text = null
      return Promise.resolve()
    },
  }
}

// A JSON Schema as providers take it: without the draft marker, which some
// reject.
function plainSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(schema).filter(([key]) => key !== '$schema'),
  )
}

// The same server `yarn mcp` runs, in process, with an empty saved wallet
// that lives only as long as this toolbox. No Claude merchant fallback, so
// every answer comes from data.
export async function earnrateToolbox(
  catalog: Catalog,
  today: string,
  version: string,
): Promise<Toolbox> {
  const store = new JsonWalletStore(
    catalog,
    memoryBackend(),
    'your saved wallet',
  )
  const handler = createMcpHandler(() =>
    createEarnrateServer({
      catalog,
      savedWallets: 'file',
      store,
      today: () => today,
      llm: null,
      missed: null,
      version,
    }),
  )
  const client = new Client(
    { name: 'earnrate-benchmark', version },
    { versionNegotiation: { mode: 'auto' } },
  )
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://earnrate.local/mcp'), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    }),
  )
  const { tools } = await client.listTools()
  return {
    instructions: client.getInstructions() ?? null,
    tools: tools.map((t) => ({
      name: t.name,
      description: t.description ?? '',
      inputSchema: plainSchema(t.inputSchema as Record<string, unknown>),
    })),
    async call(name, args) {
      try {
        const result = await client.callTool({
          name,
          arguments: (args ?? {}) as Record<string, unknown>,
        })
        const content = result.content as {
          type: string
          text?: string
        }[]
        return {
          text: content.map((c) => c.text ?? '').join('\n'),
          structured: result.structuredContent ?? null,
          isError: result.isError === true,
        }
      } catch (error) {
        return {
          text: error instanceof Error ? error.message : String(error),
          structured: null,
          isError: true,
        }
      }
    },
    async close() {
      await client.close()
      await handler.close()
    },
  }
}
