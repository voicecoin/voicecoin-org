import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, AtSign, Blocks, Download, Pickaxe, Search } from 'lucide-react'

// Like namecoin.org / dogecoin.com: what you can do with the coin, nothing else.
const ACTIONS = [
  { to: '/download', icon: <Download size={22} />, t: 'Get a wallet', p: 'Download VoiceCoin Core for your computer, or use the web wallet here. Your keys stay with you.', cta: 'Download' },
  { to: '/mining', icon: <Pickaxe size={22} />, t: 'Mine', p: 'VoiceCoin is merge-mined with Namecoin: pools mining Namecoin can mine VoiceCoin at the same time.', cta: 'How to mine' },
  { to: '/search', icon: <AtSign size={22} />, t: 'Register a .voice name', p: 'Search a name and register it in two steps. It is yours for a year and renews with any update.', cta: 'Find a name' },
  { to: '/explorer', icon: <Blocks size={22} />, t: 'Explore the chain', p: 'Blocks, transactions and recently registered names, read from a VoiceCoin node.', cta: 'Open explorer' },
]

export function Home() {
  const [q, setQ] = useState('')
  const navigate = useNavigate()
  return (
    <>
      <section className="hero container">
        <img src="/brand/icon.svg" alt="" width={96} height={96} style={{ display: 'block', margin: '0 auto 20px' }} />
        <h1>VoiceCoin</h1>
        <p className="lead">A peer-to-peer coin with .voice names. Your voice is worth keeping forever.</p>
        <form className="searchbox" onSubmit={(e) => { e.preventDefault(); const v = q.trim(); if (v) navigate(`/search?q=${encodeURIComponent(v)}`) }}>
          <div className="field">
            <Search size={22} className="lead-icon" />
            <input value={q} onChange={(e) => setQ(e.target.value.toLowerCase())} placeholder="Find your name" aria-label="Find your name" />
            <span className="suffix">.voice</span>
            <button className="btn primary lg" type="submit">Search</button>
          </div>
        </form>
      </section>

      <section className="section container" style={{ paddingTop: 24 }}>
        <div className="cards four" data-testid="home-actions">
          {ACTIONS.map((a) => (
            <Link to={a.to} className="card action" key={a.to}>
              <div className="icon-tile">{a.icon}</div>
              <h3>{a.t}</h3>
              <p>{a.p}</p>
              <span className="action-cta">{a.cta} <ArrowRight size={15} /></span>
            </Link>
          ))}
        </div>
      </section>
    </>
  )
}
