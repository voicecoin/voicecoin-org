import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AudioLines, Cpu, FileCode2, Infinity as InfinityIcon, RefreshCw, Search, ShieldOff } from 'lucide-react'
import { useWallet } from '../state/wallet'

const IDEAL = [
  { icon: <AudioLines size={20} />, t: 'Remember the voice', p: 'Every voiceprint is unique. We carve it into the chain, like a name carved in stone.' },
  { icon: <ShieldOff size={20} />, t: 'Record, never certify', p: 'The chain stores and resolves which name points to which voiceprint. It judges nothing and vouches for no one.' },
  { icon: <RefreshCw size={20} />, t: 'Voiceprints stay, names renew', p: 'An inscription, once in a block, stays forever. A name lasts one year and is renewed by its holder. If it lapses, it returns to everyone.' },
  { icon: <Cpu size={20} />, t: 'Mined in the open', p: 'Blocks are found by proof of work. No small group decides what goes into them.' },
  { icon: <FileCode2 size={20} />, t: 'Code over promises', p: 'The rules are open and anyone can check them. Trust the node you run yourself.' },
  { icon: <InfinityIcon size={20} />, t: '21 billion, no more', p: 'Rewards halve on schedule. There is never new issuance.' },
]

export function Home() {
  const [q, setQ] = useState('')
  const navigate = useNavigate()
  const w = useWallet()
  return (
    <>
      <section className="hero container">
        <div className="eyebrow"><span className="tag">.voice</span> Names and voiceprints on VoiceCoin</div>
        <h1>Your voice is worth<br /><span className="grad-text">keeping forever.</span></h1>
        <p className="lead">Register a .voice name, link the voiceprint you choose to publish, and hold VoiceCoin in a wallet whose keys never leave your device.</p>
        <form className="searchbox" onSubmit={(e) => { e.preventDefault(); const v = q.trim(); if (v) navigate(`/search?q=${encodeURIComponent(v)}`) }}>
          <div className="field">
            <Search size={22} className="lead-icon" />
            <input value={q} onChange={(e) => setQ(e.target.value.toLowerCase())} placeholder="Find your name" aria-label="Find your name" autoFocus />
            <span className="suffix">.voice</span>
            <button className="btn primary lg" type="submit">Search</button>
          </div>
        </form>
        <p className="faint small" style={{ marginTop: 16 }}>Public means permanent. Think before you inscribe.</p>
      </section>

      <section className="section container">
        <div className="center">
          <h2>The VoiceCoin ideal</h2>
          <p className="sub">Six rules the chain keeps, written into its code.</p>
        </div>
        <div className="cards">
          {IDEAL.map((x, i) => (
            <div className="card" key={x.t}>
              <span className="step-num">0{i + 1}</span>
              <div className="icon-tile">{x.icon}</div>
              <h3>{x.t}</h3>
              <p>{x.p}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="section container">
        <div className="center">
          <h2>How a name is registered</h2>
          <p className="sub">Two transactions, so nobody can see your name in the mempool and take it first.</p>
        </div>
        <div className="cards three">
          <div className="card"><span className="step-num">01</span><h3>Reserve</h3><p>Your wallet sends a sealed commitment (name_new). It hides the name behind a random salt that stays on your device.</p></div>
          <div className="card"><span className="step-num">02</span><h3>Wait 12 blocks</h3><p>About two hours on the main network. You can close the page: the salt is saved, encrypted, in your wallet.</p></div>
          <div className="card"><span className="step-num">03</span><h3>Register</h3><p>The reveal (name_firstupdate) publishes the name. It is yours for a year; any update renews it.</p></div>
        </div>
      </section>

      <section className="section container">
        <div className="center"><h2>Questions</h2></div>
        <div className="faq">
          <details><summary>What does a name cost?</summary><p>Only network fees, plus {`0.01`} VC that stays locked in the name while you hold it. There is no registrar and no annual price list.</p></details>
          <details><summary>What happens when a name expires?</summary><p>A name lives about one year (52,560 blocks) after its last update. Renewing is a free update with the same value. If you let it lapse, anyone can register it again.</p></details>
          <details><summary>Does VoiceCoin verify that a voice is really mine?</summary><p>No. The chain records which name points to which voiceprint, and whether the current holder of the name signed it. It never judges who a voice belongs to.</p></details>
          <details><summary>Is audio stored on chain?</summary><p>No. A voiceprint is a short speaker embedding (192 or 384 bytes), not a recording. It is public and permanent once inscribed.</p></details>
          <details><summary>Where are my keys?</summary><p>Only in this browser, encrypted with your passphrase. The site talks to the network through a read-only gateway that receives signed transactions, never keys. If you lose the recovery phrase, nobody can restore the wallet.</p></details>
        </div>
        <div className="center" style={{ marginTop: 40 }}>
          <Link to={w.status === 'unlocked' ? '/search' : '/wallet'} className="btn primary lg">{w.status === 'unlocked' ? 'Find your name' : 'Open a wallet'}</Link>
        </div>
      </section>
    </>
  )
}
