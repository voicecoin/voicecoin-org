// Chain features (names, balances, registration, explorer, VoiceID lookup) need a Voicecoin
// node. voicecoin.org has no public API, so by default these show how to get one instead of
// an error: the desktop wallet, or the user's own local gateway (server/gateway.mjs).
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Server } from 'lucide-react'
import { useWallet } from '../state/wallet'
import { EXAMPLE_GATEWAY } from '../lib/gateway'
import { Spinner } from './ui'
import { useT } from '../i18n'

export const NO_NODE_TITLE = 'This part needs a Voicecoin node'
export const NO_NODE_TEXT =
  'Name search, balances, name registration and the explorer read the Voicecoin chain, and this website does not run a node for you. ' +
  'Your wallet keys, addresses and message signing work without one. ' +
  'Use the desktop wallet (Voicecoin Qt), or point this page to your own local gateway.'

export function GatewaySetting() {
  const w = useWallet()
  const t = useT()
  const [v, setV] = useState(w.gateway || '')
  const [err, setErr] = useState('')
  return (
    <form className="row gap" data-testid="gateway-form" onSubmit={(e) => {
      e.preventDefault()
      try { w.setGateway(v); setErr('') } catch (x) { setErr((x as Error).message) }
    }}>
      <input className="input" value={v} onChange={(e) => setV(e.target.value)} placeholder={EXAMPLE_GATEWAY} aria-label={t('Gateway URL')} data-testid="gateway-url" />
      <button className="btn primary" type="submit">{t('Connect')}</button>
      {w.gateway && <button className="btn" type="button" onClick={() => { w.setGateway(null); setV('') }}>{t('Forget')}</button>}
      {err && <p className="hint" role="alert">{err}</p>}
    </form>
  )
}

export function NoNodePanel() {
  const w = useWallet()
  const t = useT()
  return (
    <div className="panel" data-testid="no-node">
      <h3><Server size={18} /> {t(NO_NODE_TITLE)}</h3>
      <p>{t(NO_NODE_TEXT)}</p>
      {w.node === 'unreachable' && (
        <p className="hint" data-testid="node-unreachable">{t('No answer from the gateway at {gw}. Is it running next to your node?', { gw: w.gateway || t('this site') })}</p>
      )}
      <ul className="hint">
        <li><Link to="/download">{t('Download Voicecoin Qt')}</Link>{t(': the full desktop wallet with its own node.')}</li>
        <li>{t('Already run a node? Start the gateway next to it (')}<code>npm run gateway</code>{t(', see deploy/README.md), then enter its address. It is saved in this browser only. Use http://127.0.0.1 or an https address: this https page cannot reach a plain http address on your LAN.')}</li>
      </ul>
      <GatewaySetting />
    </div>
  )
}

/** Render children only when a node is connected; otherwise explain how to get one. */
export function NeedsNode({ children }: { children: ReactNode }) {
  const w = useWallet()
  const t = useT()
  if (w.node === 'online' && w.backend) return <>{children}</>
  if (w.node === 'connecting') return <div className="page container"><div className="row muted"><Spinner /> {t('Connecting to your Voicecoin node…')}</div></div>
  return <div className="page container"><NoNodePanel /></div>
}

export function NodePage() {
  const w = useWallet()
  const t = useT()
  return (
    <div className="page container">
      <div className="page-head"><div><h1><Server size={26} /> {t('Node')}</h1><p>{w.node === 'online' ? t('Connected to Voicecoin {net} at {gw}', { net: w.net?.label ?? '', gw: w.gateway || t('this site') }) : t('Not connected to a node')}</p></div></div>
      {w.node === 'online' ? <div className="panel"><h3>{t('Gateway')}</h3><GatewaySetting /></div> : <NoNodePanel />}
    </div>
  )
}
