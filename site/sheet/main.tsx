import { render } from 'preact'
import { stackFigures } from '../app/figure-stack.ts'
import { Sheet } from './Sheet.tsx'
import '../app/app.css'
import './sheet.css'

const root = document.getElementById('sheet')
if (root) {
  root.textContent = ''
  render(<Sheet />, root)
  stackFigures(root)
  // The outline sheet.html showed until now (sheet.css).
  delete root.closest('main')?.dataset.loading
}
