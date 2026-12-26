import { useState, type ReactNode } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { Search, Wallet as WalletIcon } from 'lucide-react'
import { useWallet } from '../state/wallet'
import { isOffline } from '../lib/offline'
import { Avatar, VC } from './ui'
import { LangSwitch, useT } from '../i18n'

function WalletButton() {
  const w = useWallet()
  const navigate = useNavigate()
  const t = useT()
  if (w.status !== 'unlocked' || !w.wallet) {
    return <button className="btn primary" onClick={() => navigate('/wallet')}><WalletIcon size={16} /> {w.status === 'locked' ? t('Unlock') : t('Wallet')}</button>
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
  const t = useT()
  const label = w.node === 'online' ? w.net?.label : w.node === 'connecting' ? t('Connecting') : w.node === 'unreachable' ? t('Node not answering') : t('No node')
  const title = w.node === 'online' ? t('Connected to Voicecoin {net}', { net: w.net?.label ?? '' }) : t('Chain features need a Voicecoin node: set one up here')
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
  const t = useT()
  return (
    <form className="header-search" onSubmit={(e) => { e.preventDefault(); const v = q.trim(); if (v) { navigate(`/search?q=${encodeURIComponent(v)}`); setQ('') } }}>
      <Search size={16} />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search names')} aria-label={t('Search names')} />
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
  const t = useT()
  return (
    <div className="app">
      <header className="header vc-dark">
        <div className="container">
          <Link to="/" className="brand"><img src="/brand/voicecoin-logo.svg" alt="Voicecoin" height={34} /></Link>
          <nav className="nav">
            {nav.map(([to, label]) => <NavLink key={to} to={to} className={({ isActive }) => (isActive ? 'active' : '')}>{t(label)}</NavLink>)}
          </nav>
          <div className="header-right">
            <HeaderSearch />
            <NetworkPill />
            <WalletButton />
            <LangSwitch />
          </div>
        </div>
      </header>
      <main>{children}</main>
      <footer className="vc-footer">
        <div className="container vc-foot-cols">
          <div>
            <img src="/brand/light-background.svg" alt="Voicecoin" height={30} />
            <p>{t('An open-source peer-to-peer coin with .voice names, merge-mined with Namecoin. Record, never certify. Public means permanent.')}</p>
          </div>
          <div><h4>{t('Get started')}</h4><Link to="/download">{t('Download')}</Link><Link to="/wallet">{t('Web wallet')}</Link><Link to="/mining">{t('Mining')}</Link></div>
          <div><h4>{t('Names')}</h4><Link to="/search">{t('Register a name')}</Link><Link to="/names">{t('My names')}</Link><Link to="/voiceid">{t('VoiceID lookup')}</Link></div>
          <div><h4>{t('Resources')}</h4><Link to="/explorer">{t('Explorer')}</Link><Link to="/verify">{t('Verify a signature')}</Link><a href="https://github.com/voicecoin" target="_blank" rel="noreferrer">GitHub</a></div>
        </div>
        <div className="container vc-foot-bottom">© {new Date().getFullYear()} Voicecoin · voicecoin.org{w.net && w.net.id !== 'main' ? ` · ${t('{net}: coins have no value', { net: w.net.label })}` : ''}</div>
      </footer>
    </div>
  )
}
