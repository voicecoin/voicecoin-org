// Chain features (names, balances, registration, explorer, VoiceID lookup) need a Voicecoin
// node. voicecoin.org has no public API, so by default these show how to get one instead of
// an error: the desktop wallet, or the user's own local gateway (server/gateway.mjs).
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Server } from 'lucide-react'
import { useWallet } from '../state/wallet'
import { EXAMPLE_GATEWAY } from '../lib/gateway'
import { Spinner } from './ui'

export const NO_NODE_TITLE = 'This part needs a Voicecoin node'
export const NO_NODE_TEXT =
  'Name search, balances, name registration and the explorer read the Voicecoin chain, and this website does not run a node for you. ' +
  'Your wallet keys, addresses and message signing work without one. ' +
  'Use the desktop wallet (Voicecoin Qt), or point this page to your own local gateway.'

export function GatewaySetting() {
  const w = useWallet()
  const [v, setV] = useState(w.gateway || '')
  const [err, setErr] = useState('')
  return (
    <form className="row gap" data-testid="gateway-form" onSubmit={(e) => {
      e.preventDefault()
      try { w.setGateway(v); setErr('') } catch (x) { setErr((x as Error).message) }
    }}>
      <input className="input" value={v} onChange={(e) => setV(e.target.value)} placeholder={EXAMPLE_GATEWAY} aria-label="Gateway URL" data-testid="gateway-url" />
      <button className="btn primary" type="submit">Connect</button>
      {w.gateway && <button className="btn" type="button" onClick={() => { w.setGateway(null); setV('') }}>Forget</button>}
      {err && <p className="hint" role="alert">{err}</p>}
    </form>
  )
}

export function NoNodePanel() {
  const w = useWallet()
  return (
    <div className="panel" data-testid="no-node">
      <h3><Server size={18} /> {NO_NODE_TITLE}</h3>
      <p>{NO_NODE_TEXT}</p>
      {w.node === 'unreachable' && (
        <p className="hint" data-testid="node-unreachable">No answer from the gateway at {w.gateway || 'this site'}. Is it running next to your node?</p>
      )}
      <ul className="hint">
        <li><Link to="/download">Download Voicecoin Qt</Link>: the full desktop wallet with its own node.</li>
        <li>Already run a node? Start the gateway next to it (<code>npm run gateway</code>, see deploy/README.md), then enter its address. It is saved in this browser only. Use http://127.0.0.1 or an https address: this https page cannot reach a plain http address on your LAN.</li>
      </ul>
      <GatewaySetting />
    </div>
  )
}

/** Render children only when a node is connected; otherwise explain how to get one. */
export function NeedsNode({ children }: { children: ReactNode }) {
  const w = useWallet()
  if (w.node === 'online' && w.backend) return <>{children}</>
  if (w.node === 'connecting') return <div className="page container"><div className="row muted"><Spinner /> Connecting to your Voicecoin node…</div></div>
  return <div className="page container"><NoNodePanel /></div>
}

export function NodePage() {
  const w = useWallet()
  return (
    <div className="page container">
      <div className="page-head"><div><h1><Server size={26} /> Node</h1><p>{w.node === 'online' ? `Connected to Voicecoin ${w.net?.label ?? ''} at ${w.gateway || 'this site'}` : 'Not connected to a node'}</p></div></div>
      {w.node === 'online' ? <div className="panel"><h3>Gateway</h3><GatewaySetting /></div> : <NoNodePanel />}
    </div>
  )
}
