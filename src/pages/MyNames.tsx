import { Link } from 'react-router-dom'
import { useWallet } from '../state/wallet'
import { Avatar, NameText } from '../components/ui'
import { formatCountdown } from '../core/names'

export function MyNames() {
  const w = useWallet()
  const wallet = w.status === 'unlocked' ? w.wallet : null
  if (!wallet) return <div className="page container"><div className="panel"><h3>My names</h3><p className="hint">Open your wallet to see the names it holds.</p><Link to="/wallet" className="btn primary">Open wallet</Link></div></div>
  const domains = wallet.names.filter((n) => n.name.startsWith('dns:'))
  const pending = wallet.pending.filter((p) => p.kind !== 'voiceprint' && !wallet.ownedName(p.name))
  return (
    <div className="page container">
      <div className="page-head"><div><h1>My names</h1><p>{domains.length} name{domains.length === 1 ? '' : 's'} in this wallet</p></div><Link to="/search" className="btn primary">Register a name</Link></div>
      {domains.length + pending.length === 0 ? <div className="empty panel"><p className="hint">No names yet.</p></div> : (
        <div className="names-grid" data-testid="my-names">
          {pending.map((p) => (
            <Link to={`/name/${p.name.slice(4)}`} className="ncard" key={p.name}>
              <div className="art" style={{ background: '#1b1b2b' }}>{p.name.charAt(4)}</div>
              <div className="body"><div className="nm"><NameText name={p.name} /></div><span className="badge warn">{p.revealTxid ? 'Registering' : 'Reserved'}</span></div>
            </Link>
          ))}
          {domains.map((n) => (
            <Link to={`/name/${n.name.slice(4)}`} className="ncard" key={n.name}>
              <div className="art"><Avatar seed={n.name} size={64} /></div>
              <div className="body"><div className="nm"><NameText name={n.name} /></div>
                <div className={`small ${n.expiry?.warn ? 'warn-text' : 'muted'}`}>{n.expiry ? formatCountdown(n.expiry) : 'Unconfirmed'}</div></div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
