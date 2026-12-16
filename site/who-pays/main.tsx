import { catalog } from 'virtual:catalog'
import { decodeWhoPays } from '../../src/engine/who-pays-link.ts'

function openReader() {
  const fragment = location.hash.slice(1)
  history.replaceState(null, '', location.pathname)
  const link = decodeWhoPays(catalog, fragment)
  const heading = document.getElementById('reader')
  if (heading) heading.textContent = link.ok ? 'Shared cards' : 'Who pays?'
}

openReader()
addEventListener('hashchange', openReader)
