import { useState, type ReactNode } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { Search, Wallet as WalletIcon } from 'lucide-react'
import { useWallet } from '../state/wallet'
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
      <span className="bal" data-testid="header-balance">{VC(w.wallet.balance.confirmed + w.wallet.balance.unconfirmed)}</span>
      <Avatar seed={addr} size={28} className="av" />
    </button>
  )
}

function NetworkPill() {
  const w = useWallet()
  return (
    <span className="net-pill" title={w.online ? `Connected to VoiceCoin ${w.net?.label}` : 'Gateway unreachable'}>
      <span className={`dot ${w.online ? '' : 'off'}`} />
      <span className="lbl">{w.online ? w.net?.label : 'Offline'}</span>
      {w.online && <span data-testid="tip">#{w.tip.toLocaleString()}</span>}
    </span>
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
  ['/search', 'Names'],
  ['/names', 'My names'],
  ['/voiceid', 'VoiceID'],
  ['/wallet', 'Wallet'],
  ['/explorer', 'Explorer'],
  ['/download', 'Download'],
] as const

export function Layout({ children }: { children: ReactNode }) {
  const w = useWallet()
  return (
    <div className="app">
      <div className="glow" />
      <div className="grid-bg" />
      <header className="header">
        <div className="container">
          <Link to="/" className="brand"><img src="/logo-white.png" alt="VoiceCoin" height={26} /></Link>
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
      <footer className="footer">
        <div className="container">
          <span>VoiceCoin · voicecoin.org{w.net && w.net.id !== 'main' ? ` · ${w.net.label}: coins have no value` : ''}</span>
          <span><a href="https://github.com/voicecoin" target="_blank" rel="noreferrer">GitHub</a> · Record, never certify. Public means permanent.</span>
        </div>
      </footer>
    </div>
  )
}
