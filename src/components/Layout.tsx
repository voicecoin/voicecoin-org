import { useState, type ReactNode } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { Search, Wallet as WalletIcon } from 'lucide-react'
import { useWallet } from '../state/wallet'
import { isOffline } from '../lib/offline'
import { Avatar, VC } from './ui'

function WalletButton() {
  const w = useWallet()
  const navigate = useNavigate()
  if (w.status !== 'unlocked' || !w.wallet) {
    return <button className="btn primary" onClick={() => navigate('/wallet')}><WalletIcon size={16} /> {w.status === 'locked' ? 'Unlock' : 'Wallet'}</button>
  }
  const addr = w.wallet.receiveKey().address
  return (
    <button className="wallet-btn" onClick={() => navigate('/wallet')} title={addr}>
      <span className="bal" data-testid="header-balance">{isOffline(w.wallet.backend) ? `${addr.slice(0, 7)}…${addr.slice(-4)}` : VC(w.wallet.balance.confirmed + w.wallet.balance.unconfirmed)}</span>
      <Avatar seed={addr} size={28} className="av" />
    </button>
  )
}

function NetworkPill() {
  const w = useWallet()
  const label = w.node === 'online' ? w.net?.label : w.node === 'connecting' ? 'Connecting' : w.node === 'unreachable' ? 'Node not answering' : 'No node'
  const title = w.node === 'online' ? `Connected to Voicecoin ${w.net?.label}` : 'Chain features need a Voicecoin node: set one up here'
  return (
    <Link to="/node" className="net-pill" title={title} data-testid="net-pill">
      <span className={`dot ${w.node === 'online' ? '' : 'idle'}`} />
      <span className="lbl">{label}</span>
      {w.node === 'online' && <span data-testid="tip">#{w.tip.toLocaleString()}</span>}
    </Link>
  )
}

function HeaderSearch() {
  const [q, setQ] = useState('')
  const navigate = useNavigate()
  return (
    <form className="header-search" onSubmit={(e) => { e.preventDefault(); const v = q.trim(); if (v) { navigate(`/search?q=${encodeURIComponent(v)}`); setQ('') } }}>
      <Search size={16} />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names" aria-label="Search names" />
    </form>
  )
}

const nav = [
  ['/download', 'Download'],
  ['/mining', 'Mining'],
  ['/search', 'Names'],
  ['/explorer', 'Explorer'],
  ['/wallet', 'Web wallet'],
] as const

export function Layout({ children }: { children: ReactNode }) {
  const w = useWallet()
  return (
    <div className="app">
      <header className="header vc-dark">
        <div className="container">
          <Link to="/" className="brand"><img src="/brand/voicecoin-logo.svg" alt="Voicecoin" height={34} /></Link>
          <nav className="nav">
            {nav.map(([to, label]) => <NavLink key={to} to={to} className={({ isActive }) => (isActive ? 'active' : '')}>{label}</NavLink>)}
          </nav>
          <div className="header-right">
            <HeaderSearch />
            <NetworkPill />
            <WalletButton />
          </div>
        </div>
      </header>
      <main>{children}</main>
      <footer className="vc-footer">
        <div className="container vc-foot-cols">
          <div>
            <img src="/brand/light-background.svg" alt="Voicecoin" height={30} />
            <p>An open-source peer-to-peer coin with .voice names, merge-mined with Namecoin. Record, never certify. Public means permanent.</p>
          </div>
          <div><h4>Get started</h4><Link to="/download">Download</Link><Link to="/wallet">Web wallet</Link><Link to="/mining">Mining</Link></div>
          <div><h4>Names</h4><Link to="/search">Register a name</Link><Link to="/names">My names</Link><Link to="/voiceid">VoiceID lookup</Link></div>
          <div><h4>Resources</h4><Link to="/explorer">Explorer</Link><Link to="/verify">Verify a signature</Link><a href="https://github.com/voicecoin" target="_blank" rel="noreferrer">GitHub</a></div>
        </div>
        <div className="container vc-foot-bottom">
          <p className="vc-foot-official" data-testid="official-domains">Official sites, only these two: <a href="https://www.voicecoin.org/">www.voicecoin.org</a> (names and web wallet) and <a href="https://www.voiceweb.org/">www.voiceweb.org</a> (project site). Any other address is not us.</p>
          © {new Date().getFullYear()} Voicecoin · voicecoin.org{w.net && w.net.id !== 'main' ? ` · ${w.net.label}: coins have no value` : ''}
        </div>
      </footer>
    </div>
  )
}
