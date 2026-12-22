import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios/earnrate')
const swiftIn = (folder: string) =>
  readdirSync(path.join(APP, folder), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.swift'))
    .map((f) => path.join(folder, f))

test.each([...swiftIn('earnrateDeals'), ...swiftIn('DealsShared')])(
  '%s has no way to reach the network',
  (file) => {
    expect(readFileSync(path.join(APP, file), 'utf8')).not.toMatch(
      /URLSession|URLRequest|NSURLConnection|import (?:WebKit|Network|SafariServices)\b|WKWebView|\bNW[A-Z]\w+|CFNetwork|CFStream|CFSocket|\bsocket\(|AsyncImage|contentsOf: *URL\(string|String\(contentsOf|\.open\(|openURL/,
    )
  },
)
