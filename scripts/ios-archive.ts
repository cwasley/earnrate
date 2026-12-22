// yarn ios:archive --out <dir> [--preview]
// yarn ios:archive kind <archive>
// yarn ios:archive check <archive or .app>
// yarn ios:archive upload <archive> [--testflight-only]
// Archives the iPhone app (App Store unless --preview), says which kind an
// archive is, checks its share extension, and uploads one to App Store Connect. A preview archive only
// ever uploads for TestFlight internal testing, which App Store Connect
// won't let anyone submit for App Review.
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOCAL_MARKER } from './ios-deals-pages.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PROJECT = path.join(ROOT, 'ios/earnrate/earnrate.xcodeproj')
const TEAM = 'W9CW43H7L6'

// PreviewFeatures.label: compiled only into a preview build, and long
// enough that Swift keeps it as bytes in the binary rather than inline.
export const PREVIEW_MARKER = 'Preview build for TestFlight'

// On the command line, so every target (app, widgets, Watch, Watch
// widgets) gets it; never in the project's Release configuration.
export const PREVIEW_SETTING =
  'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) EARNRATE_PREVIEW'

export const USAGE = `yarn ios:archive --out <dir> [--preview]
yarn ios:archive kind <archive>
yarn ios:archive check <archive or .app>
yarn ios:archive upload <archive> [--testflight-only]`

export type Kind = 'preview' | 'app-store'

export type Command =
  | { command: 'archive'; out: string; preview: boolean }
  | { command: 'kind'; archive: string }
  | { command: 'check'; archive: string }
  | { command: 'upload'; archive: string; testflightOnly: boolean }

export function parseArchiveArgs(argv: string[]): Command | string {
  const flags = argv.filter((arg) => arg.startsWith('--'))
  const words = argv.filter((arg) => !arg.startsWith('--'))
  const known = new Set(['--out', '--preview', '--testflight-only'])
  const unknown = flags.find((flag) => !known.has(flag))
  if (unknown !== undefined) return `Unknown flag ${unknown}.\n${USAGE}`
  const [first, second, ...rest] = words
  if (first === 'kind' || first === 'check' || first === 'upload') {
    if (second === undefined || rest.length > 0 || flags.includes('--out'))
      return USAGE
    if (flags.includes('--preview'))
      return 'An archive is already a preview or not: --preview goes with archiving.'
    if (first !== 'upload') {
      if (flags.includes('--testflight-only')) return USAGE
      return { command: first, archive: second }
    }
    return {
      command: 'upload',
      archive: second,
      testflightOnly: flags.includes('--testflight-only'),
    }
  }
  const out = argv[argv.indexOf('--out') + 1]
  if (!flags.includes('--out') || out === undefined || out.startsWith('--'))
    return USAGE
  if (words.some((word) => word !== out) || flags.includes('--testflight-only'))
    return USAGE
  return { command: 'archive', out, preview: flags.includes('--preview') }
}

export function archiveArgs(archive: string, preview: boolean): string[] {
  return [
    '-project',
    PROJECT,
    '-scheme',
    'earnrate',
    '-configuration',
    'Release',
    '-destination',
    'generic/platform=iOS',
    '-archivePath',
    archive,
    '-allowProvisioningUpdates',
    ...(preview ? [PREVIEW_SETTING] : []),
    'archive',
  ]
}

export function projectVersion(project: string): {
  version: string
  build: string
} {
  const version = /"MARKETING_VERSION": "([^"]+)"/.exec(project)?.[1]
  const build = /"CURRENT_PROJECT_VERSION": "([^"]+)"/.exec(project)?.[1]
  if (version === undefined || build === undefined)
    throw new Error(
      'No MARKETING_VERSION or CURRENT_PROJECT_VERSION in the project',
    )
  return { version, build }
}

export function archiveName(
  version: string,
  build: string,
  kind: Kind,
): string {
  return `earnrate-${version}-${build}${kind === 'preview' ? '-preview' : ''}.xcarchive`
}

export function binaryKind(binary: Buffer): Kind {
  return binary.includes(Buffer.from(PREVIEW_MARKER)) ? 'preview' : 'app-store'
}

export function kindText(kind: Kind): string {
  return kind === 'preview' ? 'Preview build' : 'App Store build'
}

// A preview archive uploads only when the person says it's for TestFlight,
// and then only for internal testing.
export function uploadPlan(
  kind: Kind,
  testflightOnly: boolean,
): { internalOnly: boolean } | string {
  if (kind === 'preview' && !testflightOnly)
    return 'This is a preview archive. It uploads only with --testflight-only, for TestFlight internal testing; archive again without --preview for App Review.'
  return { internalOnly: kind === 'preview' || testflightOnly }
}

export function exportOptions(internalOnly: boolean): string {
  const internal = internalOnly
    ? '\n  <key>testFlightInternalTestingOnly</key>\n  <true/>'
    : ''
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>app-store-connect</string>
  <key>destination</key>
  <string>upload</string>
  <key>signingStyle</key>
  <string>automatic</string>
  <key>teamID</key>
  <string>${TEAM}</string>
  <key>manageAppVersionAndBuildNumber</key>
  <false/>${internal}
</dict>
</plist>
`
}

// EARNRATE_CHECKS swaps or drops the checked dates `yarn ios:engine`
// bundles, so an App Store archive refuses it and a preview one warns.
export function checksEnvPlan(
  kind: Kind,
  value: string | undefined,
): { warning: string | null } | string {
  if (value === undefined) return { warning: null }
  const what = `EARNRATE_CHECKS is set (${value === '' ? 'empty' : value}), so the app wouldn't bundle origin's checked dates.`
  if (kind === 'app-store')
    return `${what} Unset it to archive for the App Store.`
  return {
    warning: `${what} Fine for a TestFlight preview, never for App Review.`,
  }
}

export function archiveKind(archive: string): Kind {
  const binary = path.join(
    archive,
    'Products/Applications/earnrate.app/earnrate',
  )
  if (!existsSync(binary)) throw new Error(`No app binary at ${binary}`)
  return binaryKind(readFileSync(binary))
}

const DEALS = 'PlugIns/earnrateDeals.appex'
const DEALS_ID = 'dev.earnrate.app.deals'
const APP_GROUP = 'group.dev.earnrate.app'
// What only a simulator's made-up bank pages need.
const DEBUG_ONLY = [LOCAL_MARKER, '127.0.0.1']

export interface DealsExtension {
  files: Record<string, Buffer> // every file in it, by its path there
  id: string | null
  point: string | null
  script: string | null // its Info.plist's JavaScript file, without .js
  // The App Groups it's signed with; null for a build that isn't signed.
  groups: string[] | null
  version: Version
}

interface Version {
  version: string | null
  build: string | null
}

// Everything wrong with the share extension in a build meant for people.
// `reader` is the page script as it is in the source, `app` the version of
// the app that holds it.
export function dealsProblems(
  extension: DealsExtension | null,
  reader: Buffer,
  app: Version,
): string[] {
  if (extension === null) return [`No share extension at ${DEALS}`]
  const { files, id, point, script, groups, version } = extension
  const problems: string[] = []
  if (id !== DEALS_ID)
    problems.push(`Its bundle id is ${id ?? 'missing'}, not ${DEALS_ID}`)
  if (point !== 'com.apple.share-services')
    problems.push(`It's a ${point ?? 'nameless'} extension, not a share one`)
  if (script !== 'PageReader')
    problems.push(`Its page script is ${script ?? 'missing'}, not PageReader`)
  if (files['PageReader.js']?.equals(reader) !== true)
    problems.push("Its PageReader.js isn't the one in the source")
  if (files['PrivacyInfo.xcprivacy'] === undefined)
    problems.push('It has no PrivacyInfo.xcprivacy')
  if (groups !== null && !groups.includes(APP_GROUP))
    problems.push(`It isn't signed for ${APP_GROUP}`)
  if (
    version.version === null ||
    version.build === null ||
    version.version !== app.version ||
    version.build !== app.build
  )
    problems.push(`It's ${versionText(version)}, the app ${versionText(app)}`)
  for (const [file, bytes] of Object.entries(files)) {
    if (file.endsWith('.js') && file !== 'PageReader.js')
      problems.push(`It holds a second script, ${file}`)
    for (const text of DEBUG_ONLY)
      if (bytes.includes(text))
        problems.push(`${file} holds the debug string ${text}`)
  }
  return problems
}

function versionText({ version, build }: Version): string {
  return `${version ?? 'no version'} (${build ?? 'no build'})`
}

function plistValue(file: string, key: string): string | null {
  const result = spawnSync(
    'plutil',
    ['-extract', key, 'raw', '-o', '-', file],
    { encoding: 'utf8' },
  )
  return result.status === 0 ? result.stdout.trim() : null
}

function bundleVersion(bundle: string): Version {
  const info = path.join(bundle, 'Info.plist')
  return {
    version: plistValue(info, 'CFBundleShortVersionString'),
    build: plistValue(info, 'CFBundleVersion'),
  }
}

function signedGroups(bundle: string): string[] | null {
  if (spawnSync('codesign', ['-d', bundle]).status !== 0) return null
  const xml = spawnSync(
    'codesign',
    ['-d', '--entitlements', '-', '--xml', bundle],
    { encoding: 'utf8' },
  ).stdout
  const list =
    /<key>com\.apple\.security\.application-groups<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(
      xml,
    )?.[1] ?? ''
  return [...list.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1] ?? '')
}

function readDealsExtension(app: string): DealsExtension | null {
  const dir = path.join(app, DEALS)
  if (!existsSync(dir)) return null
  const info = path.join(dir, 'Info.plist')
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
  return {
    files: Object.fromEntries(
      files.map((file) => [path.relative(dir, file), readFileSync(file)]),
    ),
    id: plistValue(info, 'CFBundleIdentifier'),
    point: plistValue(info, 'NSExtension.NSExtensionPointIdentifier'),
    script: plistValue(
      info,
      'NSExtension.NSExtensionAttributes.NSExtensionJavaScriptPreprocessingFile',
    ),
    groups: signedGroups(dir),
    version: bundleVersion(dir),
  }
}

// Throws on a share extension that mustn't ship. A signed one is required in
// an archive, which is what gets uploaded.
export function checkDeals(build: string): string {
  const archived = !build.replace(/\/$/, '').endsWith('.app')
  const app = archived
    ? path.join(build, 'Products/Applications/earnrate.app')
    : build
  const extension = readDealsExtension(app)
  const problems = dealsProblems(
    extension,
    readFileSync(path.join(ROOT, 'ios/earnrate/DealsShared/PageReader.js')),
    bundleVersion(app),
  )
  if (archived && extension?.groups === null) problems.push("It isn't signed")
  if (problems.length > 0)
    throw new Error(`The share extension: ${problems.join('; ')}`)
  return extension?.groups === null
    ? 'Share extension is right (not signed, so its App Group is unchecked)'
    : 'Share extension is right'
}

function xcodebuild(args: string[], log: string): void {
  const result = spawnSync('xcodebuild', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 1 << 30,
  })
  if (result.error !== undefined)
    throw new Error(`xcodebuild couldn't start: ${result.error.message}`)
  writeFileSync(log, `${result.stdout}${result.stderr}`)
  if (result.status !== 0)
    throw new Error(
      `xcodebuild failed (exit ${String(result.status)}); log: ${log}`,
    )
}

function archive(out: string, preview: boolean): void {
  const dir = path.resolve(out)
  const kind: Kind = preview ? 'preview' : 'app-store'
  const checks = checksEnvPlan(kind, process.env.EARNRATE_CHECKS)
  if (typeof checks === 'string') throw new Error(checks)
  if (checks.warning !== null) process.stderr.write(`${checks.warning}\n`)
  const { version, build } = projectVersion(
    readFileSync(path.join(PROJECT, 'project.xcproj'), 'utf8'),
  )
  const name = archiveName(version, build, kind)
  const final = path.join(dir, name)
  if (existsSync(final))
    throw new Error(
      `${final} already exists: bump the build number, or move the old archive away.`,
    )
  mkdirSync(dir, { recursive: true })
  execFileSync('node', [path.join(ROOT, 'scripts/build-ios-engine.ts')], {
    cwd: ROOT,
    stdio: 'inherit',
  })
  const working = path.join(dir, `building-${name}`)
  xcodebuild(archiveArgs(working, preview), path.join(dir, 'archive.log'))
  const built = archiveKind(working)
  if (built !== kind)
    throw new Error(
      `Asked for ${kindText(kind)} but the binary is ${kindText(built)}; left at ${working}`,
    )
  checkDeals(working)
  renameSync(working, final)
  const note = `earnrate ${version} (${build}): ${kindText(kind)}\n${final}\n`
  writeFileSync(path.join(dir, 'build.txt'), note)
  process.stdout.write(note)
}

function upload(archivePath: string, testflightOnly: boolean): void {
  const kind = archiveKind(archivePath)
  const plan = uploadPlan(kind, testflightOnly)
  if (typeof plan === 'string') throw new Error(plan)
  checkDeals(archivePath)
  const temp = mkdtempSync(path.join(tmpdir(), 'earnrate-export-'))
  const options = path.join(temp, 'ExportOptions.plist')
  writeFileSync(options, exportOptions(plan.internalOnly))
  xcodebuild(
    [
      '-exportArchive',
      '-archivePath',
      archivePath,
      '-exportOptionsPlist',
      options,
      '-exportPath',
      path.join(temp, 'export'),
      '-allowProvisioningUpdates',
    ],
    path.join(path.dirname(path.resolve(archivePath)), 'upload.log'),
  )
  process.stdout.write(
    `Uploaded ${path.basename(archivePath)}: ${kindText(kind)}${plan.internalOnly ? ' (TestFlight internal testing only)' : ''}\n`,
  )
}

function main(argv: string[]): number {
  const parsed = parseArchiveArgs(argv)
  if (typeof parsed === 'string') {
    process.stderr.write(`${parsed}\n`)
    return 1
  }
  try {
    if (parsed.command === 'archive') archive(parsed.out, parsed.preview)
    else if (parsed.command === 'kind')
      process.stdout.write(`${kindText(archiveKind(parsed.archive))}\n`)
    else if (parsed.command === 'check')
      process.stdout.write(`${checkDeals(parsed.archive)}\n`)
    else upload(parsed.archive, parsed.testflightOnly)
    return 0
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`)
    return 1
  }
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  process.exitCode = main(process.argv.slice(2))
}
