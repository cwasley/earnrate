import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import { expect, test } from 'vitest'
import {
  blackPng,
  buildInput,
  DEFAULT_PHONES,
  displayChoices,
  knownScreen,
  missingIntents,
  PHONES,
  SCREENS,
  writeWallet,
} from '../scripts/ios-sim.ts'

test('the simulator uses the Card for here name', () => {
  const script = readFileSync(
    new URL('../scripts/ios-sim.ts', import.meta.url),
    'utf8',
  )
  expect(script).toContain('Card for here control')
  expect(script).not.toContain('Card for Here')
})

function png(
  width: number,
  height: number,
  pixel: (x: number, y: number) => number[],
  filter = 0,
  channels = 4,
): Buffer {
  const chunk = (kind: string, data: Buffer) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(data.length, 0)
    head.write(kind, 4, 'ascii')
    return Buffer.concat([head, data, Buffer.alloc(4)])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = channels === 4 ? 6 : 2
  const rows: number[] = []
  for (let y = 0; y < height; y++) {
    rows.push(filter)
    let left = new Array<number>(channels).fill(0)
    for (let x = 0; x < width; x++) {
      const p = pixel(x, y).slice(0, channels)
      rows.push(
        ...(filter === 1 ? p.map((v, i) => (v - (left[i] ?? 0)) & 255) : p),
      )
      left = p
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.from(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const black = () => [0, 0, 0, 255]

test('a display that is off reads as black, with or without row filters', () => {
  expect(blackPng(png(6, 4, black))).toBe(true)
  expect(blackPng(png(6, 4, black, 1))).toBe(true)
  expect(blackPng(png(6, 4, black, 0, 3))).toBe(true)
})

test('one lit pixel is enough to read as lit', () => {
  const dot = (x: number, y: number) =>
    x === 5 && y === 3 ? [0, 0, 1, 255] : black()
  expect(blackPng(png(6, 4, dot))).toBe(false)
  expect(blackPng(png(6, 4, dot, 1))).toBe(false)
  expect(blackPng(png(6, 4, () => [12, 12, 14, 255]))).toBe(false)
})

test('the displays come from simctl refusing a screenshot on the Duo', () => {
  const message = `Command failed: xcrun simctl io F1965D90 screenshot x.png
An error was encountered processing the command (domain=NSPOSIXErrorDomain, code=22):
Cannot choose between 2 displays. Specify one with --display:
    --display=3  LCD-1 (primary-1) 2007x2853
    --display=1  LCD (primary) 1398x2034
Invalid argument
`
  expect(displayChoices(message)).toEqual([
    { id: '3', label: 'LCD-1 (primary-1)', pixels: 2007 * 2853 },
    { id: '1', label: 'LCD (primary)', pixels: 1398 * 2034 },
  ])
  expect(displayChoices('Command failed: Invalid device: nope')).toEqual([])
})

test('the Duo has a short name but is not in the default smoke run', () => {
  expect(PHONES.duo).toBe('iPhone Duo')
  expect(DEFAULT_PHONES).toEqual(['17e', '18pm'])
})

test('a screen is found by its name or its -EarnrateOpen value', () => {
  expect(knownScreen('answer-whole-foods')?.open).toBe('answer:Whole Foods')
  expect(knownScreen('answer:Whole Foods')?.name).toBe('answer-whole-foods')
  expect(knownScreen('welcome')?.open).toBeNull()
  expect(knownScreen('answer:Target')).toBeUndefined()
})

test('notes and Finder files never make the build stale', () => {
  expect(buildInput('/repo/ios/CLAUDE.md')).toBe(false)
  expect(buildInput('/repo/src/engine/CLAUDE.md')).toBe(false)
  expect(buildInput('/repo/ios/earnrate/.DS_Store')).toBe(false)
  expect(
    buildInput('/repo/ios/earnrate/earnrate.xcodeproj/xcuserdata/a/b.plist'),
  ).toBe(false)
  expect(buildInput('/repo/ios/earnrate/earnrate/CardData.swift')).toBe(true)
  expect(buildInput('/repo/data/cards/amex-gold.yaml')).toBe(true)
  expect(buildInput('/repo/src/engine/rank.ts')).toBe(true)
})

test('a build without App Intents metadata in the app or the widget is caught', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ios-sim-intents-'))
  try {
    const app = path.join(dir, 'earnrate.app')
    const widgets = path.join(app, 'PlugIns/earnrateWidgets.appex')
    mkdirSync(widgets, { recursive: true })
    expect(missingIntents(app)).toEqual([
      'earnrate.app',
      'earnrateWidgets.appex',
    ])
    mkdirSync(path.join(app, 'Metadata.appintents'))
    expect(missingIntents(app)).toEqual(['earnrateWidgets.appex'])
    mkdirSync(path.join(widgets, 'Metadata.appintents'))
    expect(missingIntents(app)).toEqual([])
    rmSync(widgets, { recursive: true })
    expect(missingIntents(app)).toEqual(['earnrateWidgets.appex'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('smoke launches clear the previous partner even with an empty wallet', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ios-sim-partner-'))
  const file = path.join(dir, 'partner.json')
  try {
    writeFileSync(file, 'kept')
    writeWallet(dir, null, false)
    expect(existsSync(file)).toBe(true)
    writeWallet(dir, null, true)
    expect(existsSync(file)).toBe(false)
    expect(knownScreen('who-pays-keep')?.args).toBeUndefined()
    for (const name of [
      'who-pays-replace',
      'who-pays-partner',
      'who-pays-plans-partner',
      'answer-both',
    ])
      expect(knownScreen(name)?.args).toContain('-EarnratePartner')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('each managed launch starts with Easy mode off', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ios-sim-easy-'))
  const file = path.join(dir, 'easy-mode.json')
  try {
    writeFileSync(file, 'kept')
    writeWallet(dir, null, false)
    expect(existsSync(file)).toBe(true)
    writeWallet(dir, null, true)
    expect(existsSync(file)).toBe(false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('empty-wallet screens open without the welcome over them', () => {
  const app = readFileSync(
    new URL('../ios/earnrate/earnrate/AppModel.swift', import.meta.url),
    'utf8',
  )
  const exempt = /if (screen\.[^\n]*) \{\n\s*welcome = false/.exec(app)?.[1]
  if (!exempt) throw new Error('No welcome exemption in AppModel.swift')
  const prefixes = [...exempt.matchAll(/hasPrefix\("([^"]+)"\)/g)].map(
    (m) => m[1] ?? '',
  )
  const exact = [...exempt.matchAll(/screen == "([^"]+)"/g)].map(
    (m) => m[1] ?? '',
  )
  const shown = SCREENS.filter(
    (s) => s.wallet === 'empty' && s.open && !s.args?.includes('-welcomed'),
  )
    .map((s) => s.open ?? '')
    .filter((o) => !exact.includes(o) && !prefixes.some((p) => o.startsWith(p)))
  expect(shown).toEqual([])
})

test('every Day one screen the smoke run opens is one the app routes', () => {
  const app = readFileSync(
    new URL('../ios/earnrate/earnrate/AppModel.swift', import.meta.url),
    'utf8',
  )
  const dayOne = SCREENS.filter((s) => s.open?.startsWith('day-one'))
  expect(dayOne.map((s) => s.name)).toEqual([
    'offer-deadlines-day-one',
    'day-one',
    'day-one-credit',
    'day-one-preview',
    'day-one-offer',
    'day-one-editor',
    'day-one-invite',
  ])
  for (const s of dayOne) {
    const [kind] = (s.open ?? '').split(':')
    expect(app).toContain(`case "${String(kind)}" where parts.count == 2:`)
    for (const part of (s.open ?? '').split('#').slice(1))
      expect(
        app.includes(`contains("${part}")`) || part.startsWith('credit='),
      ).toBe(true)
  }
})
