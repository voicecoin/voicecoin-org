import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Download, Droplets, KeyRound, Lock, Pickaxe, Send, Unlock } from 'lucide-react'
import { newMnemonic, isValidMnemonic } from '../core/keys'
import { formatAmount, parseAmount } from '../core/amount'
import { isValidAddress } from '../core/address'
import { bytesToHex } from '../core/bytes'
import { MIN_PASSPHRASE } from '../core/vault'
import type { Draft } from '../core/builder'
import { api } from '../lib/gateway'
import { useWallet } from '../state/wallet'
import { NEEDS_NODE, isOffline } from '../lib/offline'
import { NetworkSelect } from '../components/NetworkSelect'
import { SignPanel } from '../components/SignVerify'
import { FeeConfirm } from '../components/FeeConfirm'
import { ReceiveQr, ScanQr } from '../components/Qr'
import { isLoopbackGateway } from '../lib/gateway'
import { Alert, NameText, Spinner, VC, short, useAction } from '../components/ui'

export function WalletPage() {
  const w = useWallet()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const next = params.get('next')
  // Key path: an unlock started from a name page goes back to that page.
  useEffect(() => {
    if (w.status === 'unlocked' && next && next.startsWith('/') && !next.startsWith('//')) navigate(next, { replace: true })
  }, [w.status, next, navigate])
  if (w.status === 'loading') return <div className="page container"><div className="row muted"><Spinner /> Connecting to Voicecoin…</div></div>
  if (w.status === 'none') return <CreateWallet />
  if (w.status === 'locked') return <UnlockWallet />
  return <WalletHome />
}

function CreateWallet() {
  const w = useWallet()
  const a = useAction()
  const [mode, setMode] = useState<'new' | 'import'>('new')
  const [words] = useState(() => newMnemonic(24))
  const [phrase, setPhrase] = useState('')
  const [saved, setSaved] = useState(false)
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const mnemonic = mode === 'new' ? words : phrase.trim().toLowerCase().split(/\s+/).join(' ')
  const ok = (mode === 'new' ? saved : isValidMnemonic(mnemonic)) && pass.length >= MIN_PASSPHRASE && pass === pass2
  return (
    <div className="page container" style={{ maxWidth: 760 }}>
      <div className="page-head"><div><h1>Your wallet</h1><p>Keys are created in this browser and never leave it. No node is needed to create, restore or sign.</p></div><NetworkSelect /></div>
      <div className="tabs">
        <button className={`tab ${mode === 'new' ? 'active' : ''}`} onClick={() => setMode('new')}>Create new</button>
        <button className={`tab ${mode === 'import' ? 'active' : ''}`} onClick={() => setMode('import')} data-testid="tab-import">Import phrase</button>
      </div>
      <div className="panel">
        {mode === 'new' ? (
          <>
            <h3><KeyRound size={16} /> Recovery phrase</h3>
            <p className="hint">Write these 24 words down, in order, and keep them offline. They are the only way to restore the wallet and its names.</p>
            <div className="words" data-testid="words">{words.split(' ').map((x, i) => <span className="word" key={i}><small>{i + 1}</small> {x}</span>)}</div>
            <label className="check" style={{ marginTop: 16 }}><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} data-testid="saved" /> I wrote the phrase down</label>
          </>
        ) : (
          <>
            <h3>Recovery phrase</h3>
            <textarea className="textarea" rows={3} value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder="12 or 24 words" data-testid="phrase" />
            {phrase && !isValidMnemonic(mnemonic) && <div className="field-error">Not a valid recovery phrase.</div>}
          </>
        )}
        <p className="hint" style={{ marginTop: 16 }} data-testid="risk-note">Test coins have no value. Official sites: www.voicecoin.org and www.voiceweb.org only. No one from Voicecoin will ever ask for your recovery phrase or private key. A browser wallet is for small amounts: do not keep large amounts in it.</p>
        <h3 style={{ marginTop: 24 }}>Passphrase for this device</h3>
        <p className="hint">Encrypts the wallet in this browser. At least {MIN_PASSPHRASE} characters.</p>
        <div className="stack">
          <input className="input" type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Passphrase" data-testid="pass" />
          <input className="input" type="password" value={pass2} onChange={(e) => setPass2(e.target.value)} placeholder="Repeat passphrase" data-testid="pass2" />
          <button className="btn primary lg" disabled={!ok || a.busy} data-testid="create" onClick={() => a.run(() => w.create(mnemonic, pass))}>
            {a.busy ? <Spinner /> : <Lock size={16} />} {mode === 'new' ? 'Create wallet' : 'Import wallet'}
          </button>
        </div>
        {a.error && <Alert>{a.error}</Alert>}
      </div>
    </div>
  )
}

function UnlockWallet() {
  const w = useWallet()
  const a = useAction()
  const [pass, setPass] = useState('')
  return (
    <div className="page container" style={{ maxWidth: 520 }}>
      <NetworkSelect />
      <div className="panel">
        <h3><Unlock size={16} /> Unlock wallet</h3>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); a.run(() => w.unlock(pass)) }}>
          <input className="input" type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="Passphrase" autoFocus data-testid="unlock-pass" />
          <button className="btn primary" disabled={!pass || a.busy} data-testid="unlock">{a.busy ? <Spinner /> : 'Unlock'}</button>
        </form>
        {a.error && <Alert>{a.error}</Alert>}
        <button className="btn ghost sm" style={{ marginTop: 16 }} onClick={() => { if (confirm('Remove this wallet from this browser? Without the recovery phrase it cannot be restored.')) w.forget() }}>Remove wallet from this browser</button>
      </div>
    </div>
  )
}

function WalletHome() {
  const w = useWallet()
  const wallet = w.wallet!
  const a = useAction()
  const key = wallet.receiveKey()
  const b = wallet.balance
  const offline = isOffline(wallet.backend)
  const regtest = w.net.id === 'regtest' && !offline
  return (
    <div className="page container">
      <div className="page-head">
        <div><h1>Wallet</h1><p>{w.net.label} · keys stay in this browser{offline ? ' · no node connected' : ''}</p></div>
        <div className="row">
          <button className="btn sm" onClick={() => {
            const blob = new Blob([w.exportVault() ?? ''], { type: 'application/json' })
            const u = URL.createObjectURL(blob); const el = document.createElement('a'); el.href = u; el.download = `voicecoin-wallet-${w.net?.id}.json`; el.click(); URL.revokeObjectURL(u)
          }}><Download size={14} /> Encrypted backup</button>
          <button className="btn sm" onClick={w.lock} data-testid="lock"><Lock size={14} /> Lock</button>
        </div>
      </div>
      <p className="faint small" data-testid="risk-note-home">Test coins have no value. Official sites: www.voicecoin.org and www.voiceweb.org only. Do not keep large amounts in a browser wallet. No one from Voicecoin will ever ask for your recovery phrase or private key.</p>
      {w.error && <Alert kind="warn">{w.error}</Alert>}
      <GatewayLine />
      <div className="two-col">
        <div>
          <div className="panel">
            <div className="small muted">Balance</div>
            {offline ? (
              <p className="hint" data-testid="balance-needs-node">{NEEDS_NODE} <Link to="/node">Connect your node</Link> or use Voicecoin Qt.</p>
            ) : (<>
              <div style={{ fontSize: 34, fontWeight: 800 }} data-testid="balance">{VC(b.confirmed)}</div>
              <div className="small muted">{b.unconfirmed ? `+ ${VC(b.unconfirmed)} unconfirmed · ` : ''}<span data-testid="locked">{VC(b.lockedInNames)}</span> locked in names</div>
              {b.immature > 0n && <div className="small muted" data-testid="immature">+ {VC(b.immature)} immature block rewards: spendable here at 100 confirmations; Voicecoin Qt shows them at 101</div>}
            </>)}
            <h3 style={{ marginTop: 18 }}>Receive</h3>
            <ReceiveQr address={key.address} />
            {regtest && (
              <div className="row" style={{ marginTop: 16 }}>
                <button className="btn sm" data-testid="faucet" disabled={a.busy} onClick={() => a.run(async () => {
                  await api('/regtest/faucet', { method: 'POST', body: { script: bytesToHex(key.scripts.p2wpkh) } })
                  await api('/regtest/mine', { method: 'POST', body: { blocks: 1 } })
                  await w.refresh()
                })}><Droplets size={14} /> Get 10 test VC</button>
                <button className="btn sm" data-testid="mine" disabled={a.busy} onClick={() => a.run(async () => {
                  await api('/regtest/mine', { method: 'POST', body: { blocks: 12 } })
                  await w.refresh()
                })}><Pickaxe size={14} /> Mine 12 blocks</button>
                <span className="faint small">Regtest only: test VC has no value</span>
              </div>
            )}
            {a.error && <Alert>{a.error}</Alert>}
          </div>
          {!offline && <NextStep />}
          {offline ? <div className="panel"><h3><Send size={16} /> Send VC</h3><p className="hint">{NEEDS_NODE}</p></div> : <SendPanel />}
          <SignPanel />
        </div>
        <div>
          <div className="panel" data-testid="wallet-names">
            <h3>Names</h3>
            {offline ? <p className="hint">Your names are read from the chain: connect a node to see them.</p> : wallet.names.length === 0 && wallet.pending.length === 0 ? <p className="hint">No names yet. <Link to="/search">Find one</Link>.</p> : (
              <div className="stack" style={{ marginTop: 12 }}>
                {wallet.pending.filter((p) => !wallet.ownedName(p.name)).map((p) => <Link key={p.name} to={`/name/${p.name.replace(/^dns:/, '')}`} className="line"><NameText name={p.name} /><span className="badge warn">{p.revealTxid ? 'Registering' : 'Reserved'}</span></Link>)}
                {wallet.names.map((n) => <Link key={n.name} to={n.name.startsWith('dns:') ? `/name/${n.name.slice(4)}` : `/explorer/tx/${n.coin.txid}`} className="line"><NameText name={n.name} /><span className="faint small">{n.expiry ? `${n.expiry.blocksLeft} blocks left` : 'unconfirmed'}</span></Link>)}
              </div>
            )}
          </div>
          <div className="panel">
            <h3>Activity</h3>
            {offline ? <p className="hint">Activity is read from the chain: connect a node to see it.</p> : wallet.history.length === 0 ? <p className="hint">No transactions yet.</p> : (
              <div className="stack" style={{ marginTop: 12 }} data-testid="history">
                {wallet.history.slice(0, 20).map((h) => (
                  <Link key={h.txid} to={`/explorer/tx/${h.txid}`} className="line">
                    <span>{h.label}<br /><span className="faint small mono">{short(h.txid, 6)} · {h.height === null ? 'pending' : `block ${h.height}`}</span></span>
                    <span className={`mono ${h.delta >= 0n ? 'ok-text' : ''}`}>{h.delta >= 0n ? '+' : ''}{VC(h.delta)}</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function SendPanel() {
  const w = useWallet()
  const wallet = w.wallet!
  const a = useAction()
  const [to, setTo] = useState('')
  const [amt, setAmt] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [sent, setSent] = useState('')
  const [note, setNote] = useState('')
  const okTo = !!w.net && isValidAddress(to, w.net)
  return (
    <div className="panel">
      <h3><Send size={16} /> Send VC</h3>
      {draft ? (
        <div className="stack">
          <div className="line"><span className="k">To</span><span className="mono small">{short(to, 10)}</span></div>
          <div className="line"><span className="k">Amount</span><span className="mono">{VC(draft.sent)}</span></div>
          <div className="line"><span className="k">Network fee</span><span className="mono">{VC(draft.fee)}</span></div>
          <div className="row">
            <FeeConfirm draft={draft}>{(ok) => <button className="btn primary" disabled={a.busy || !ok} data-testid="send-confirm" onClick={() => a.run(async () => {
              setSent(await wallet.broadcast(draft)); setDraft(null); setTo(''); setAmt(''); await w.refresh()
            })}>{a.busy ? <Spinner /> : 'Send'}</button>}</FeeConfirm>
            <button className="btn ghost" onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div className="stack">
          <input className="input" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="Voicecoin address" data-testid="send-to" />
          <ScanQr net={w.net} onResult={(r) => { setTo(r.address); if (r.amount !== undefined) setAmt(formatAmount(r.amount)); setNote(r.label || r.message || '') }} />
          {note && <p className="faint small" data-testid="send-note">From the QR code: {note}</p>}
          {to && !okTo && <div className="field-error" data-testid="send-to-error">Not a valid {w.net.label} address.</div>}
          <input className="input" value={amt} onChange={(e) => setAmt(e.target.value.trim())} placeholder="Amount in VC" inputMode="decimal" data-testid="send-amount" />
          <button className="btn" disabled={!okTo || !amt || a.busy} data-testid="send-review" onClick={() => a.run(async () => {
            const fee = await wallet.feeRates()
            setDraft(wallet.draftSend(to, parseAmount(amt), fee.normal))
          })}>Review</button>
        </div>
      )}
      {sent && <Alert kind="ok">Sent: <Link to={`/explorer/tx/${sent}`} className="mono">{short(sent, 8)}</Link></Alert>}
      {a.error && <Alert>{a.error}</Alert>}
    </div>
  )
}

/** What to do next on the key path: get coins, then register a name, then look it up. */
function NextStep() {
  const w = useWallet()
  const wallet = w.wallet!
  const b = wallet.balance
  const hasCoins = b.confirmed + b.unconfirmed > 0n
  const names = wallet.names.filter((n) => n.name.startsWith('dns:'))
  let body
  if (!hasCoins && names.length === 0) body = <>Next: get some VC. {w.net?.id === 'regtest' ? 'Use "Get 10 test VC" above, ' : ''}mine with a merged-mining pool (<Link to="/mining">Mining</Link>), or receive VC at the address above.</>
  else if (names.length === 0 && wallet.pending.length === 0) body = <>Next: register your first name. <Link to="/search" className="pill" style={{ marginLeft: 8 }} data-testid="next-register">Find a .voice name</Link></>
  else if (names.length) body = <>Your names are on chain. <Link to={`/name/${names[0].name.slice(4)}`}>{names[0].name.slice(4)}</Link> · <Link to="/explorer">Explorer</Link></>
  else return null
  return <div className="panel next-step" data-testid="next-step">{body}</div>
}

/** Which node the wallet trusts for balances, fees and broadcast; warns when it is not on this machine. */
function GatewayLine() {
  const w = useWallet()
  if (w.node !== 'online' || w.gateway === null) return null
  const local = isLoopbackGateway(w.gateway)
  return (
    <div className="panel" data-testid="gateway-line" style={{ padding: '12px 18px' }}>
      <div className="line"><span className="k">Node gateway</span><span className="mono small" data-testid="gateway-active">{w.gateway || 'this site (dev proxy)'}</span><Link to="/node" className="small">Change</Link></div>
      {!local && (
        <Alert kind="warn"><span data-testid="gateway-remote">This gateway is not on your machine. It sees which addresses you look up and can show false balances, payments and names, or quote high fees. Use a gateway next to your own node, on 127.0.0.1.</span></Alert>
      )}
    </div>
  )
}
