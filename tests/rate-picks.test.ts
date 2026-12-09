import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { pickName } from '../src/engine/rule-text.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()

test("/rate's category picks use My wallet's short pick names", () => {
  const source = readFileSync(path.join(ROOT, 'site/rate/Rate.tsx'), 'utf8')
  const editor = source.slice(source.indexOf('function PicksEditor'))
  expect(editor).toMatch(/pickName\(catalog, card, choice\.id, o\)/)
  expect(editor).not.toMatch(/optionName\(/)
})

test('every pick reads short enough for a phone menu', () => {
  const long = catalog.cards.flatMap((card) =>
    card.choices.flatMap((choice) =>
      Object.keys(choice.options)
        .map((o) => pickName(catalog, card, choice.id, o))
        .filter((name) => name.length > 50)
        .map((name) => `${card.id}: ${name}`),
    ),
  )
  expect(long).toEqual([])
})

test("/rate's one-pick choices are radio buttons whose names wrap, not a select that cuts them", () => {
  const source = readFileSync(path.join(ROOT, 'site/rate/Rate.tsx'), 'utf8')
  const editor = source.slice(
    source.indexOf('function PicksEditor'),
    source.indexOf('\n}\n', source.indexOf('function PicksEditor')),
  )
  expect(editor).not.toMatch(/<select\b/)
  expect(editor).toMatch(
    /choice\.pick === 1 \? \(\s*<fieldset[^>]*>[\s\S]*?<label class="check"[\s\S]*?type="radio"/,
  )
})
