import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const COLORS = path.join(ROOT, 'ios', 'earnrate', 'Shared', 'Colors.xcassets')

type ColorSet = {
  colors: {
    appearances?: { appearance: string; value: string }[]
    color: { components: { red: string; green: string; blue: string } }
  }[]
}

async function colorSet(
  name: string,
): Promise<{ light: number[]; dark: number[] }> {
  const set = JSON.parse(
    await readFile(
      path.join(COLORS, `${name}.colorset`, 'Contents.json'),
      'utf8',
    ),
  ) as ColorSet
  const rgb = (dark: boolean) => {
    const entry = set.colors.find(
      (c) => (c.appearances?.some((a) => a.value === 'dark') ?? false) === dark,
    )
    if (entry === undefined)
      throw new Error(`${name} has no ${dark ? 'dark' : 'light'} color`)
    const { red, green, blue } = entry.color.components
    return [red, green, blue].map((v) => Number(v) / 255)
  }
  return { light: rgb(false), dark: rgb(true) }
}

const luminance = (rgb: number[]) => {
  const [r = 0, g = 0, b = 0] = rgb.map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)
}

test('the destructive red reads at 4.5:1 on the surface and canvas, light and dark', async () => {
  const red = await colorSet('Destructive')
  for (const name of ['Surface', 'Canvas']) {
    const back = await colorSet(name)
    expect(contrast(red.light, back.light)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(red.dark, back.dark)).toBeGreaterThanOrEqual(4.5)
  }
})
