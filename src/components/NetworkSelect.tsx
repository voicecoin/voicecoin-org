import { NETWORKS } from '../core/networks'
import { NETWORK_IDS } from '../lib/offline'
import { useWallet } from '../state/wallet'
import { Alert } from './ui'

/** Network picker for the web wallet. Without a node the choice is used; a node decides when connected. */
export function NetworkSelect() {
  const w = useWallet()
  const nodeSet = w.node === 'online' && !!w.backend
  return (
    <div className="stack" data-testid="network-select">
      <label className="row gap small muted">
        Network
        <select className="input" style={{ width: 'auto' }} value={nodeSet ? w.net.id : w.chosen} disabled={nodeSet}
          onChange={(e) => w.setNetwork(e.target.value as typeof w.chosen)} aria-label="Network" data-testid="network">
          {NETWORK_IDS.map((id) => <option key={id} value={id}>{NETWORKS[id].label}</option>)}
        </select>
        {nodeSet && <span className="faint">set by your node</span>}
      </label>
      {w.mismatch && (
        <Alert kind="warn">
          <span data-testid="network-mismatch">Your node is on {w.net.label}, but this device was set to {NETWORKS[w.chosen].label}. The wallet follows the node: {w.net.label} keys and addresses are shown.</span>
        </Alert>
      )}
    </div>
  )
}
