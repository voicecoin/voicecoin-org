import { Link } from 'react-router-dom'
import { useWallet } from '../state/wallet'
import { Avatar, NameText } from '../components/ui'
import { countdownText } from '../lib/i18n-core'
import { useT } from '../i18n'

export function MyNames() {
  const w = useWallet()
  const t = useT()
  const wallet = w.status === 'unlocked' ? w.wallet : null
  if (!wallet) return <div className="page container"><div className="panel"><h3>{t('My names')}</h3><p className="hint">{t('Open your wallet to see the names it holds.')}</p><Link to="/wallet" className="btn primary">{t('Open wallet')}</Link></div></div>
  const domains = wallet.names.filter((n) => n.name.startsWith('dns:'))
  const pending = wallet.pending.filter((p) => p.kind !== 'voiceprint' && !wallet.ownedName(p.name))
  return (
    <div className="page container">
      <div className="page-head"><div><h1>{t('My names')}</h1><p>{domains.length === 1 ? t('1 name in this wallet') : t('{n} names in this wallet', { n: domains.length })}</p></div><Link to="/search" className="btn primary">{t('Register a name')}</Link></div>
      {domains.length + pending.length === 0 ? <div className="empty panel"><p className="hint">{t('No names yet.')}</p></div> : (
        <div className="names-grid" data-testid="my-names">
          {pending.map((p) => (
            <Link to={`/name/${p.name.slice(4)}`} className="ncard" key={p.name}>
              <div className="art" style={{ background: '#1b1b2b' }}>{p.name.charAt(4)}</div>
              <div className="body"><div className="nm"><NameText name={p.name} /></div><span className="badge warn">{p.revealTxid ? t('Registering') : t('Reserved')}</span></div>
            </Link>
          ))}
          {domains.map((n) => (
            <Link to={`/name/${n.name.slice(4)}`} className="ncard" key={n.name}>
              <div className="art"><Avatar seed={n.name} size={64} /></div>
              <div className="body"><div className="nm"><NameText name={n.name} /></div>
                <div className={`small ${n.expiry?.warn ? 'warn-text' : 'muted'}`}>{n.expiry ? countdownText(n.expiry, t) : t('Unconfirmed')}</div></div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
