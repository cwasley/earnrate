import { expect, test } from 'vitest'
import {
  FEATURES,
  listed,
  parseSwitch,
  switched,
} from '../scripts/app-switch.ts'
import { AppOffSchema } from '../src/data/catalog-file.ts'

test('every feature the list knows has a name of its own', () => {
  const names = Object.values(FEATURES).map((f) => f.name)
  expect(Object.keys(FEATURES).sort()).toEqual(
    [...AppOffSchema.element.options].sort(),
  )
  expect(new Set(names).size).toBe(names.length)
})

test('one bank goes off and comes back without touching the others', () => {
  const off = switched(['dealsChase'], 'off', 'dealsAmex')
  expect(off).toEqual(expect.arrayContaining(['dealsAmex', 'dealsChase']))
  expect(off).toHaveLength(2)
  expect(switched(off, 'on', 'dealsAmex')).toEqual(['dealsChase'])
  expect(switched(off, 'off', 'dealsAmex')).toEqual(off)
})

test('turning Deals back on leaves a bank that was off on its own off', () => {
  const off = switched(['dealsAmex'], 'off', 'deals')
  expect(switched(off, 'on', 'deals')).toEqual(['dealsAmex'])
})

test('the list says a bank is off when all of Deals is', () => {
  expect(listed(['deals'])).toMatch(/^chase +off, with deals/m)
  expect(listed([])).toMatch(/^chase +on/m)
})

test('reads the command and refuses anything else', () => {
  expect(parseSwitch([])).toBe('list')
  expect(parseSwitch(['off', 'amex'])).toEqual({
    to: 'off',
    key: 'dealsAmex',
    now: false,
  })
  expect(parseSwitch(['on', 'deals', '--now'])).toEqual({
    to: 'on',
    key: 'deals',
    now: true,
  })
  for (const bad of [['off'], ['off', 'citi'], ['stop', 'amex'], ['--now']])
    expect(parseSwitch(bad)).toBeNull()
})
