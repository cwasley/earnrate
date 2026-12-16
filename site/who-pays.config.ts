import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { pageHashes } from './statement.config.ts'
import { statementPolicy } from './statement-policy.ts'
import { catalogModule } from './vite.config.ts'
import { readerPolicy, withReaderHeaders } from './who-pays-policy.ts'

function readerPage(): Plugin {
  let policy = ''
  return {
    name: 'earnrate-private-reader',
    enforce: 'post',
    async generateBundle(_options, bundle) {
      const page = bundle['who-pays.html']
      const entry = Object.values(bundle).find(
        (output) => output.type === 'chunk' && output.isEntry,
      )
      if (
        page?.type !== 'asset' ||
        entry?.type !== 'chunk' ||
        Object.keys(bundle).length !== 2
      )
        throw new Error('The reader must build as one page and one entry')

      const icon = await readFile(
        path.join(import.meta.dirname, 'public/favicon.svg'),
        'utf8',
      )
      const source = String(page.source)
      const script = `<script type="module" crossorigin src="/${entry.fileName}"></script>`
      const iconLink = '<link rel="icon" href="/favicon.svg?v=2" />'
      const markup = source.replace(script, '').replace(iconLink, '')
      if (
        !source.includes(script) ||
        !source.includes(iconLink) ||
        /\b(?:src|srcset|href|style|action|poster|data|on\w+)\s*=|<\s*(?:script|iframe|object|embed|base|form|link)\b|http-equiv\s*=|\burl\s*\(|@import/i.test(
          markup,
        )
      )
        throw new Error('Unexpected load or executable markup in Who pays')

      const code = entry.code
        .replace(/<\/script/gi, '<\\/script')
        .replace(/<!--/g, '<\\!--')
      let html = source
        .replace(script, () => `<script type="module">${code}</script>`)
        .replace(
          iconLink,
          () =>
            `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(icon.trim())}" />`,
        )
      const hashes = pageHashes(html)
      const meta = statementPolicy(hashes, { meta: true })
      html = html.replace(
        '<meta charset="utf-8" />',
        `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${meta}" />`,
      )
      policy = readerPolicy(html)
      if (policy !== statementPolicy(hashes))
        throw new Error('Invalid Who pays policy')
      page.source = html
      Reflect.deleteProperty(bundle, entry.fileName)
    },
    async writeBundle(options) {
      const file = path.join(options.dir ?? '', '_headers')
      const existing = await readFile(file, 'utf8')
      await writeFile(file, withReaderHeaders(existing, policy))
    },
  }
}

export default defineConfig({
  root: import.meta.dirname,
  publicDir: false,
  plugins: [catalogModule(), readerPage()],
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    outDir: '../site-dist',
    emptyOutDir: false,
    modulePreload: false,
    rolldownOptions: { input: path.join(import.meta.dirname, 'who-pays.html') },
  },
})
