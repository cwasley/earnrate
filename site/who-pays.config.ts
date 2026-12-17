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
      const outputs = Object.values(bundle)
      const style = outputs.find(
        (output) => output.type === 'asset' && output.fileName.endsWith('.css'),
      )
      const entry = outputs.find(
        (output) => output.type === 'chunk' && output.isEntry,
      )
      if (
        page?.type !== 'asset' ||
        entry?.type !== 'chunk' ||
        outputs.length !== (style ? 3 : 2)
      )
        throw new Error('Unexpected reader build outputs')

      const icon = await readFile(
        path.join(import.meta.dirname, 'public/favicon.svg'),
        'utf8',
      )
      let source = String(page.source)
      if (style?.type === 'asset') {
        const link = `<link rel="stylesheet" crossorigin href="/${style.fileName}">`
        const css =
          typeof style.source === 'string'
            ? style.source
            : new TextDecoder().decode(style.source)
        if (!source.includes(link) || !source.includes('</style>'))
          throw new Error('Missing reader stylesheet or shell style')
        // Escapes can disguise a loading function. A closing style tag would
        // turn stylesheet text into markup when moved into the document.
        if (
          /\\|<\/style|<!--|@import|(?:url|src|image|image-set)\s*\(/i.test(css)
        )
          throw new Error('Unexpected content in reader stylesheet')
        source = source
          .replace(link, '')
          .replace('</style>', () => `\n${css}</style>`)
        Reflect.deleteProperty(bundle, style.fileName)
      }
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
