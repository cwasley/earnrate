import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { answer, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { NO_DEALS } from '../src/engine/deals.ts'
import { baseWallet, TODAY } from './golden/fixtures.ts'
import { dealsFor } from './golden/deals-fixtures.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
beforeAll(() => {
  useCatalog(catalog)
})

describe('deals change nothing else in an answer', () => {
  test('with no deals at the store, or none saved, the answer is the same', () => {
    const wallet = baseWallet()
    const request = { query: 'CVS $20', wallet, today: TODAY }
    const without = JSON.stringify(answer(request))
    for (const deals of [
      undefined,
      null,
      NO_DEALS,
      dealsFor(catalog, wallet, 'Harbor Drug', TODAY),
      { format: 9 },
      'damaged',
    ])
      expect(JSON.stringify(answer({ ...request, deals }))).toBe(without)
  })
})

describe('deals stay apart from the ranking', () => {
  const imports = async (file: string) =>
    [
      ...(await readFile(path.join(ROOT, file), 'utf8')).matchAll(
        /\bfrom '([^']+)'/g,
      ),
    ].map((m) => m[1] ?? '')

  test('src/engine/deals.ts never touches recommend.ts, a clock or Node', async () => {
    const from = await imports('src/engine/deals.ts')
    expect(from.length).toBeGreaterThan(4)
    expect(from.filter((f) => /recommend|evaluate|^node:/.test(f))).toEqual([])
    const text = await readFile(path.join(ROOT, 'src/engine/deals.ts'), 'utf8')
    expect(text).not.toMatch(/new Date\(\)|Date\.now|localToday|Math\.random/)
  })

  test('nothing else in src/ reads deals', async () => {
    const files = (
      await readdir(path.join(ROOT, 'src'), { recursive: true })
    ).filter((f) => f.endsWith('.ts') && f !== path.join('engine', 'deals.ts'))
    for (const f of files)
      expect(
        (await imports(path.join('src', f))).filter((i) =>
          /(?:^|\/)deals\.ts$/.test(i),
        ),
        f,
      ).toEqual([])
  })
})
