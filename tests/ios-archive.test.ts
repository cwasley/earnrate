import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  archiveArgs,
  archiveName,
  binaryKind,
  checksEnvPlan,
  exportOptions,
  kindText,
  parseArchiveArgs,
  PREVIEW_MARKER,
  PREVIEW_SETTING,
  projectVersion,
  uploadPlan,
  USAGE,
} from '../scripts/ios-archive.ts'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate')
const source = (file: string) => readFileSync(path.join(SWIFT, file), 'utf8')

describe('yarn ios:archive', () => {
  test('names the archive kind', () => {
    expect(kindText('app-store')).toBe('App Store build')
    expect(kindText('preview')).toBe('Preview build')
  })

  test('archives for the App Store unless --preview is given', () => {
    expect(parseArchiveArgs(['--out', 'dir'])).toEqual({
      command: 'archive',
      out: 'dir',
      preview: false,
    })
    expect(parseArchiveArgs(['--out', 'dir', '--preview'])).toEqual({
      command: 'archive',
      out: 'dir',
      preview: true,
    })
    expect(parseArchiveArgs(['--preview'])).toBe(USAGE)
    expect(parseArchiveArgs(['--out', 'dir', '--testflight-only'])).toBe(USAGE)
    expect(parseArchiveArgs(['--out', 'dir', '--previews'])).toContain(
      'Unknown flag --previews',
    )
    expect(parseArchiveArgs(['kind', 'a.xcarchive'])).toEqual({
      command: 'kind',
      archive: 'a.xcarchive',
    })
    expect(parseArchiveArgs(['upload', 'a.xcarchive'])).toEqual({
      command: 'upload',
      archive: 'a.xcarchive',
      testflightOnly: false,
    })
    expect(
      parseArchiveArgs(['upload', 'a.xcarchive', '--testflight-only']),
    ).toEqual({
      command: 'upload',
      archive: 'a.xcarchive',
      testflightOnly: true,
    })
    expect(parseArchiveArgs(['upload', 'a.xcarchive', '--preview'])).toContain(
      'goes with archiving',
    )
  })

  test('a preview archive adds EARNRATE_PREVIEW for every target from the command line', () => {
    const plain = archiveArgs('/out/a.xcarchive', false)
    const preview = archiveArgs('/out/a.xcarchive', true)
    expect(plain.join(' ')).not.toContain('EARNRATE_PREVIEW')
    expect(plain).toContain('Release')
    expect(plain.at(-1)).toBe('archive')
    expect(preview).toEqual([...plain.slice(0, -1), PREVIEW_SETTING, 'archive'])
    expect(PREVIEW_SETTING).toBe(
      'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) EARNRATE_PREVIEW',
    )
    expect(preview.filter((arg) => arg === '-target')).toEqual([])
  })

  test('names the archive by version, build and kind', () => {
    const { version, build } = projectVersion(
      source('earnrate.xcodeproj/project.xcproj'),
    )
    expect(version).toMatch(/^\d+\.\d+(\.\d+)?$/)
    expect(build).toMatch(/^\d+$/)
    expect(archiveName('1.8', '81', 'preview')).toBe(
      'earnrate-1.8-81-preview.xcarchive',
    )
    expect(archiveName('1.8', '82', 'app-store')).toBe(
      'earnrate-1.8-82.xcarchive',
    )
  })

  test('tells a preview binary by the label only a preview build compiles', () => {
    expect(binaryKind(Buffer.from(`\0abc\0${PREVIEW_MARKER}\0`))).toBe(
      'preview',
    )
    expect(binaryKind(Buffer.from('\0Preview build\0'))).toBe('app-store')
    expect(Buffer.byteLength(PREVIEW_MARKER)).toBeGreaterThan(15)
    expect(source('earnrate/PreviewFeatures.swift')).toMatch(
      new RegExp(
        `#if EARNRATE_PREVIEW\\s*(//.*\\s*)*static let label = "${PREVIEW_MARKER}"\\s*#endif`,
      ),
    )
    expect(source('earnrate/WalletSettingsSheet.swift')).toMatch(
      /RowLinkTo\(title: "About earnrate"\) \{ AboutView\(\) \}\s*\} footer: \{\s*#if EARNRATE_PREVIEW\s*Text\(verbatim: PreviewFeatures\.label\)[^\n]*\s*#endif\s*\}/,
    )
    const holders = readdirSync(SWIFT, { recursive: true })
      .map(String)
      .filter(
        (file) => file.endsWith('.swift') && !file.includes('DerivedData'),
      )
      .filter((file) => source(file).includes(PREVIEW_MARKER))
    expect(holders).toEqual(['earnrate/PreviewFeatures.swift'])
  })

  test('uploads a preview archive only with --testflight-only, and then for internal testing only', () => {
    expect(uploadPlan('preview', false)).toContain('--testflight-only')
    expect(uploadPlan('preview', true)).toEqual({ internalOnly: true })
    expect(uploadPlan('app-store', false)).toEqual({ internalOnly: false })
    expect(uploadPlan('app-store', true)).toEqual({ internalOnly: true })
    expect(exportOptions(true)).toContain(
      '<key>testFlightInternalTestingOnly</key>\n  <true/>',
    )
    expect(exportOptions(false)).not.toContain('testFlightInternalTestingOnly')
    expect(exportOptions(false)).toContain('<string>app-store-connect</string>')
  })

  test('export never lets App Store Connect renumber a build, so a reused build number fails', () => {
    for (const internal of [true, false])
      expect(exportOptions(internal)).toContain(
        '<key>manageAppVersionAndBuildNumber</key>\n  <false/>',
      )
  })

  test('EARNRATE_CHECKS stops an App Store archive and only warns for a preview', () => {
    expect(checksEnvPlan('app-store', undefined)).toEqual({ warning: null })
    expect(checksEnvPlan('preview', undefined)).toEqual({ warning: null })
    expect(checksEnvPlan('app-store', '')).toContain(
      'EARNRATE_CHECKS is set (empty)',
    )
    expect(checksEnvPlan('app-store', '/tmp/s.json')).toContain(
      'Unset it to archive for the App Store',
    )
    const preview = checksEnvPlan('preview', '/tmp/s.json')
    if (typeof preview === 'string') throw new Error(preview)
    expect(preview.warning).toContain('/tmp/s.json')
    expect(preview.warning).toContain('never for App Review')
  })
})
