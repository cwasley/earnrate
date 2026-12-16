export const WHO_PAYS_PATHS = ['/who-pays', '/who-pays.html', '/who-pays/']
const DENY =
  "default-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"

// Preview trusts only the build's exact policy shape, including one SHA-256
// each for the entry and stylesheet. Redirects and missing assets run nothing.
const metaPolicy =
  /<meta http-equiv="Content-Security-Policy" content="(default-src 'none'; script-src 'sha256-[A-Za-z0-9+/]{43}='; style-src 'sha256-[A-Za-z0-9+/]{43}='; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none')" \/>/

export function readerPolicy(html: string): string {
  const meta = metaPolicy.exec(html)?.[1]
  return meta ? `${meta}; frame-ancestors 'none'` : DENY
}

export function readerHeaders(policy: string) {
  return {
    'Content-Security-Policy': policy,
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-transform',
    'X-Robots-Tag': 'noindex, nofollow',
  }
}

const BEGIN = '# who-pays: written by site/who-pays.config.ts'
const END = '# who-pays: end'

export function withReaderHeaders(headers: string, policy: string): string {
  const fields = Object.entries(readerHeaders(policy))
    .map(([name, value]) => `  ${name}: ${value}`)
    .join('\n')
  const block = [
    BEGIN,
    ...WHO_PAYS_PATHS.map((route) => `${route}\n${fields}`),
    END,
    '',
  ].join('\n')
  const start = headers.indexOf(BEGIN)
  if (start < 0)
    return headers + (headers.endsWith('\n') ? '\n' : '\n\n') + block
  const end = headers.indexOf(END + '\n', start)
  if (end < 0) throw new Error('Incomplete Who pays header block')
  return headers.slice(0, start) + block + headers.slice(end + END.length + 1)
}
