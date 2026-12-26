// D3/D7 (issue voicecoin-wallet #7): subdomains outlive their parent on chain. Before someone
// registers or buys a parent, and again after it arrived in their wallet, list the subdomains
// they do not hold. Resolvers (this site, the wallet, the gateway) hide the ones older than the
// parent's current owner (src/core/subdomains.ts), but they stay on chain until they expire.
import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useWallet } from '../state/wallet'
import { subdomainsWire } from '../lib/gateway'
import type { SubdomainView } from '../core/wallet'
import { Alert, NameText } from './ui'

type Row = { name: string; ours: boolean; status: string }

export function SubdomainsWarning({ parent, who }: { parent: string; who: 'buyer' | 'holder' }) {
  const w = useWallet()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const wallet = w.status === 'unlocked' ? w.wallet : null
  useEffect(() => {
    let live = true
    // With an unlocked wallet the verdict is computed in this browser; without one, the gateway's.
    const load = wallet
      ? wallet.subdomainsOf(parent).then((l) => (l ?? []).map((s: SubdomainView) => ({ name: s.name, ours: s.ours, status: s.error ? 'unknown' : s.check!.status })))
      : subdomainsWire(parent).then((l) => l.map((s) => ({ name: s.name, ours: false, status: s.subdomain?.status ?? 'unknown' })))
    load.then((r) => { if (live) { setRows(r); setErr('') } }).catch((e) => live && setErr((e as Error).message))
    return () => { live = false }
  }, [wallet, parent, w.tip, w.version])
  const p = parent.replace(/^dns:/, '')
  if (err) return <Alert kind="warn">Could not list the subdomains of {p}: {err}. Check them on your own node before you buy this name.</Alert>
  const foreign = rows?.filter((r) => !r.ours) ?? []
  if (!foreign.length) return null
  const n = foreign.length
  const s = n === 1 ? '' : 's'
  return (
    <div className="panel" style={{ borderColor: '#d97706' }} role="status" data-testid={`subs-warning-${who}`}>
      <h3 style={{ color: '#b45309' }}><AlertTriangle size={16} /> {n} subdomain{s} of {p} {n === 1 ? 'belongs' : 'belong'} to someone else</h3>
      <p className="hint">
        {who === 'buyer'
          ? `They stay on chain after you take ${p}, and you cannot re-create them until they expire. This site, the wallet and the gateway hide them once you hold ${p}; other software may still show them.`
          : `They were created before you held ${p} (or are held by someone else). This site, the wallet and the gateway hide the older ones; they stay on chain until they expire.`}
      </p>
      <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
        {foreign.map((r) => (
          <li key={r.name} data-testid="foreign-sub" data-status={r.status}><NameText name={r.name} /> <span className="muted small">{r.status === 'live' ? '(resolves)' : '(hidden)'}</span></li>
        ))}
      </ul>
    </div>
  )
}
