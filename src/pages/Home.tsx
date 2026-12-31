import { useEffect, useState } from 'react'
import { QuantumField } from '../components/QuantumField'
import { Link, useNavigate } from 'react-router-dom'
import { Search } from 'lucide-react'
import { useWallet } from '../state/wallet'
import { useT } from '../i18n'

// Layout after dogecoin.com (dark hero with the coin, then plain sections),
// features after namecoin.org (download, coins, names, explorer, mining), kept short.
// "Getting started" is the key path: wallet -> coins -> name -> explorer.
export function Home() {
  const [q, setQ] = useState('')
  const navigate = useNavigate()
  const w = useWallet()
  const t = useT()
  const regtest = w.net?.id === 'regtest'
  return (
    <>
      <section className="vc-hero">
        <QuantumField />
        <div className="container vc-hero-in">
          <div className="vc-coin-wrap">
            <img src="/brand/icon.svg" alt="" className="vc-coin" width={220} height={220} />
            <Bubble />
          </div>
          <h1 className="vc-title">Voicecoin</h1>
          <p className="vc-tag">{t('your voice, kept forever')}</p>
          <form className="vc-search" onSubmit={(e) => { e.preventDefault(); const v = q.trim(); if (v) navigate(`/search?q=${encodeURIComponent(v)}`) }}>
            <Search size={20} />
            <input value={q} onChange={(e) => setQ(e.target.value.toLowerCase())} placeholder={t('Find your name')} aria-label={t('Find your name')} />
            <span className="sfx">.voice</span>
            <button className="pill" type="submit">{t('Search')}</button>
          </form>
        </div>
      </section>

      <section className="vc-sec container vc-two">
        <div>
          <h2>{t('What is Voicecoin?')}</h2>
          <p className="vc-lead">{t('An open-source peer-to-peer coin with names on its blockchain.')}</p>
          <p>{t('Voicecoin is a decentralized network of nodes that keeps a public ledger of coins and of')} <b>{t('.voice names')}</b>{t('. A name can point to a payment address and to a voiceprint its holder chooses to publish. The chain records which name points to what; it does not judge or certify anyone.')}</p>
          <p>{t("It is built on Namecoin's code. It is merge-mined with Bitcoin, alongside Namecoin, or mined on its own with SHA-256d. There are 21 billion VC in total, released by mining. Anyone can mine.")}</p>
        </div>
        <div className="vc-two-img"><img src="/brand/icon.svg" alt="" width={200} height={200} /></div>
      </section>

      <section className="vc-sec container" id="start">
        <h2>{t('Getting started')}</h2>
        <ol className="vc-steps" data-testid="home-actions">
          <li>
            <span className="n">01</span>
            <h3>{t('Get a wallet')}</h3>
            <p>{t('Run Voicecoin Qt, the desktop wallet with its own full node. Or open the web wallet here: keys stay in this browser, and balances and names come from your own node.')}</p>
            <div className="row"><Link className="pill" to="/download">{t('Get Voicecoin Qt')}</Link><Link className="pill alt" to="/wallet">{t('Web wallet')}</Link></div>
          </li>
          <li>
            <span className="n">02</span>
            <h3>{t('Get some VC')}</h3>
            <p>{t('Mine Voicecoin with your own node, or merge-mine it on Bitcoin, or receive VC from someone at your wallet address.')}{regtest ? ' ' + t('On this test network the web wallet has a faucet.') : ''}</p>
            <div className="row"><Link className="pill" to="/mining">{t('How to mine')}</Link></div>
          </li>
          <li>
            <span className="n">03</span>
            <h3>{t('Register a .voice name')}</h3>
            <p>{t('Reserve the name, wait 12 blocks, then complete the registration, in Voicecoin Qt or in the web wallet connected to your node. It lasts a year and renews with any update.')}</p>
            <div className="row"><Link className="pill" to="/search">{t('Find a name')}</Link></div>
          </li>
          <li>
            <span className="n">04</span>
            <h3>{t('See it on the chain')}</h3>
            <p>{t('Look up blocks, transactions and names in the explorer. It reads your own node: run the gateway next to it and connect this page.')}</p>
            <div className="row"><Link className="pill" to="/explorer">{t('Explorer')}</Link><Link className="pill alt" to="/node">{t('Connect your node')}</Link></div>
          </li>
        </ol>
      </section>

      <section className="vc-sec vc-grey">
        <div className="container">
          <h2>{t('Questions')}</h2>
          <div className="vc-faq">
            <details><summary>{t('What does a name cost?')}</summary><p>{t('Network fees only, plus 0.01 VC that stays locked in the name while you hold it.')}</p></details>
            <details><summary>{t('What happens when a name expires?')}</summary><p>{t('A name lives about one year (52,560 blocks) after its last update. Renewing is an update with the same value. If it lapses, anyone can register it.')}</p></details>
            <details><summary>{t('How is Voicecoin mined?')}</summary><p>{t('With SHA-256d, on its own or by merged mining with Bitcoin: a miner on Bitcoin can mine Voicecoin with the same work. See')} <Link to="/mining">{t('Mining')}</Link>{t('.')}</p></details>
            <details><summary>{t('Is a voiceprint audio?')}</summary><p>{t('No. It is a short speaker embedding, not a recording. Once inscribed it is public and permanent.')}</p></details>
            <details><summary>{t('Does voicecoin.org run a node for me?')}</summary><p>{t('No. There is no hosted API. Name search, balances, registration and the explorer work through Voicecoin Qt, or through a small gateway you run next to your own node (see')} <Link to="/download">{t('Download')}</Link>{t('). Creating a wallet, addresses and signing messages work here without a node.')}</p></details>
            <details><summary>{t('Where are my keys?')}</summary><p>{t('Only on your device. The web wallet encrypts them with your passphrase in this browser and sends the network signed transactions only. Keep your recovery phrase offline.')}</p></details>
          </div>
        </div>
      </section>
    </>
  )
}

// Speech bubble over the coin: three short lines, one every 2 minutes with a soft fade.
const BUBBLE_EVERY_MS = 2 * 60 * 1000

const LINE_COUNT = 3

function Bubble() {
  const t = useT()
  const lines = [t('Your voice, your coin.'), t('Register your .voice name in two steps.'), t('Your name, kept on the chain forever.')]
  const [i, setI] = useState(0)
  const [shown, setShown] = useState(true)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let t: number | undefined
    const id = window.setInterval(() => {
      setShown(false)
      t = window.setTimeout(() => { setI((n) => (n + 1) % LINE_COUNT); setShown(true) }, 800)
    }, BUBBLE_EVERY_MS)
    return () => { window.clearInterval(id); window.clearTimeout(t) }
  }, [])
  return (
    <div className="vc-bubble" aria-live="polite">
      <span className={`vc-bubble-text${shown ? '' : ' out'}`}>{lines[i]}</span>
    </div>
  )
}
