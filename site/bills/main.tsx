import { render } from 'preact'
import { WalletBoundary } from '../app/WalletBoundary.tsx'
import { Bills } from './Bills.tsx'
import '../app/app.css'
import './bills.css'

const root = document.getElementById('bills')
if (root) {
  root.textContent = ''
  render(
    <WalletBoundary ownWallet={() => true}>
      <Bills />
    </WalletBoundary>,
    root,
  )
}
