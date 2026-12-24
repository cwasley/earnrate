import './jitless.ts'
import { render } from 'preact'
import '../app/app.css'
import { deviceOf } from '../events.ts'
import './statement.css'
import { StatementCheck } from './Statement.tsx'

if (deviceOf(navigator.userAgent) === 'android')
  document.documentElement.dataset.android = 'none'

const root = document.getElementById('check')
if (root) {
  root.textContent = ''
  render(<StatementCheck />, root)
}
