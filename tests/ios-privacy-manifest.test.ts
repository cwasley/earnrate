import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios', 'earnrate')

// Apple's required-reason APIs, by the names Swift code reaches them through.
const REQUIRED_REASON = {
  NSPrivacyAccessedAPICategoryUserDefaults: /\bUserDefaults\b|@AppStorage\b/,
  NSPrivacyAccessedAPICategoryFileTimestamp:
    /creationDate|modificationDate|ModificationDate|attributesOfItem|\b[fl]?stat\(|getattrlist/,
  NSPrivacyAccessedAPICategoryDiskSpace:
    /volumeAvailableCapacity|volumeTotalCapacity|systemFreeSize|systemSize|\bstatv?fs\(/,
  NSPrivacyAccessedAPICategorySystemBootTime: /systemUptime|mach_absolute_time/,
  NSPrivacyAccessedAPICategoryActiveKeyboards: /activeInputModes/,
}

// Each target's own folder and the shared ones it compiles, whole or in part
// (project.xcproj).
const TARGETS = [
  {
    name: 'earnrate',
    folders: ['earnrate', 'Shared', 'DealsShared', 'WatchShared'],
    reasons: ['CA92.1'],
  },
  {
    name: 'earnrateWidgets',
    folders: ['earnrateWidgets', 'Shared'],
    reasons: [],
  },
  {
    name: 'earnrateDeals',
    folders: ['earnrateDeals', 'DealsShared', 'Shared'],
    reasons: [],
  },
  { name: 'Watch', folders: ['Watch', 'WatchShared'], reasons: [] },
  {
    name: 'WatchWidgets',
    folders: ['WatchWidgets', 'WatchShared'],
    reasons: [],
  },
]

async function sources(folders: string[]): Promise<string> {
  const texts: string[] = []
  for (const folder of folders) {
    const entries = await readdir(path.join(APP, folder), {
      withFileTypes: true,
      recursive: true,
    })
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith('.swift'))
        texts.push(await readFile(path.join(e.parentPath, e.name), 'utf8'))
    }
  }
  return texts.join('\n')
}

const strings = (xml: string) =>
  [...xml.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1] ?? '')

describe.each(TARGETS)(
  '$name privacy manifest',
  ({ name, folders, reasons }) => {
    test('declares exactly the required-reason APIs its code uses', async () => {
      const manifest = await readFile(
        path.join(APP, name, 'PrivacyInfo.xcprivacy'),
        'utf8',
      )
      const code = await sources(folders)
      const used = Object.entries(REQUIRED_REASON)
        .filter(([, pattern]) => pattern.test(code))
        .map(([category]) => category)
      const declared = strings(manifest).filter((s) =>
        s.startsWith('NSPrivacyAccessedAPICategory'),
      )
      expect(declared).toEqual(used)
      expect(strings(manifest).filter((s) => !declared.includes(s))).toEqual(
        reasons,
      )
    })

    test('says no tracking and no collected data', async () => {
      const manifest = await readFile(
        path.join(APP, name, 'PrivacyInfo.xcprivacy'),
        'utf8',
      )
      expect(manifest).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/)
      expect(manifest).toMatch(
        /<key>NSPrivacyTrackingDomains<\/key>\s*<array\/>/,
      )
      expect(manifest).toMatch(
        /<key>NSPrivacyCollectedDataTypes<\/key>\s*<array\/>/,
      )
    })

    test('is in a folder the target builds', async () => {
      const project = await readFile(
        path.join(APP, 'earnrate.xcodeproj', 'project.xcproj'),
        'utf8',
      )
      const { files } = JSON.parse(
        project.replaceAll(/,(\s*[\]}])/g, '$1'),
      ) as { files: { path?: string; 'target-membership'?: string[] }[] }
      expect(files.find((f) => f.path === name)?.['target-membership']).toEqual(
        [name],
      )
    })
  },
)
