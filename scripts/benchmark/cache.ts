import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ProviderAnswer } from './providers/types.ts'

export type Condition = 'alone' | 'tools'

export type CacheKey = {
  provider: string
  model: string
  condition: Condition
  caseId: string
}

type Entry = CacheKey & {
  promptHash: string
  answeredAt: string
  answer: ProviderAnswer
}

// What the model was shown, so an answer to an older wording isn't reused.
export function promptHash(parts: string[]): string {
  return createHash('sha256').update(parts.join('\u0000')).digest('hex')
}

const safe = (part: string) => part.replace(/[^A-Za-z0-9._-]/g, '_')

// One JSON file per answer, so a rerun pays only for what's missing.
export class AnswerCache {
  readonly dir: string

  constructor(dir: string) {
    this.dir = dir
  }

  private file(key: CacheKey): string {
    return path.join(
      this.dir,
      safe(key.provider),
      safe(key.model),
      key.condition,
      `${safe(key.caseId)}.json`,
    )
  }

  async get(key: CacheKey, hash: string): Promise<ProviderAnswer | null> {
    let text: string
    try {
      text = await readFile(this.file(key), 'utf8')
    } catch {
      return null
    }
    const entry = JSON.parse(text) as Entry
    return entry.promptHash === hash ? entry.answer : null
  }

  async set(key: CacheKey, hash: string, answer: ProviderAnswer) {
    const file = this.file(key)
    await mkdir(path.dirname(file), { recursive: true })
    const entry: Entry = {
      ...key,
      promptHash: hash,
      answeredAt: new Date().toISOString(),
      answer,
    }
    await writeFile(file, `${JSON.stringify(entry, null, 2)}\n`)
  }
}
