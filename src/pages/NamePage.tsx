import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CalendarClock, Check, Clock, Lock, RefreshCw, Send, Wallet as WalletIcon } from 'lucide-react'
import { parseDomain, formatCountdown, expiry, type ParsedDomain } from '../core/names'
import { addressScript } from '../core/script'
import { scriptToAddress, isValidAddress } from '../core/address'
import { hexToBytes } from '../core/bytes'
import { parseVoiceID, serializeVoiceID } from '../core/voiceprint'
import { NAME_LOCKED_AMOUNT } from '../core/networks'
import type { Draft } from '../core/builder'
import type { PendingName } from '../core/wallet'
import { nameWire, type NameWire } from '../lib/gateway'
import { useWallet } from '../state/wallet'
import { Review } from '../components/Review'
import { VoiceprintPanel, VoiceprintRecord } from '../components/VoiceprintPanel'
import { Alert, Avatar, Mono, NameText, Spinner, VC, useAction } from '../components/ui'
import { SubdomainsWarning } from '../components/SubdomainsWarning'
import { hiddenReason } from '../core/subdomains'

export function NamePage() {
  const { name: param = '' } = useParams()
  const w = useWallet()
  const [d, setD] = useState<ParsedDomain | null>(null)
  const [rec, setRec] = useState<NameWire | null | undefined>(undefined)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      const pd = parseDomain(param)
      setD(pd)
      setRec(await nameWire(pd.name))
      setError('')
    } catch (e) { setError((e as Error).message) }
  }, [param])
  useEffect(() => { setRec(undefined); load() }, [load])
  useEffect(() => { load() }, [w.tip, w.version, load])

  if (error) return <div className="page container"><Alert>{error}</Alert></div>
  if (!d || rec === undefined) return <div className="page container"><div className="row muted"><Spinner /> Loading…</div></div>

  const wallet = w.status === 'unlocked' ? w.wallet : null
  const pending = wallet?.pending.find((p) => p.name === d.name)
  const mine = wallet?.ownedName(d.name)
  const available = !rec || rec.expired
  const owner = rec && w.net ? scriptToAddress(addressScript(hexToBytes(rec.script)), w.net) : null
  // D3-B: a subdomain the resolver hides (older than its parent's current owner) shows no records.
  const hidden = rec && !rec.expired && rec.subdomain && rec.subdomain.status !== 'live' ? rec.subdomain : null

  return (
    <div className="page container">
      <div className="name-hero">
        <Avatar seed={d.name} size={84} className="av" />
        <div style={{ minWidth: 0 }}>
          <h1 data-testid="name-title"><NameText name={d.name} /></h1>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {pending && !pending.revealTxid && <span className="badge warn" data-testid="name-status">Reserved</span>}
            {pending?.revealTxid && !mine?.confirmed && <span className="badge warn" data-testid="name-status">Registering</span>}
            {!pending && available && <span className="badge ok" data-testid="name-status">Available</span>}
            {!available && !pending && <span className="badge taken" data-testid="name-status">Registered</span>}
            {hidden && <span className="badge warn" data-testid="name-hidden">Hidden</span>}
            {mine && <span className="badge you">You</span>}
          </div>
        </div>
      </div>

      <div className="two-col">
        <div>
          {!d.parent && !pending && <SubdomainsWarning parent={d.name} who={mine ? 'holder' : 'buyer'} />}
          {pending ? <PendingPanel p={pending} /> : available ? <RegisterPanel d={d} /> : hidden ? <HiddenPanel check={hidden} /> : <RecordPanel rec={rec!} owner={owner} />}
          {mine && !pending && <ManagePanel name={d.name} />}
          {mine?.confirmed && !pending && !d.parent && <VoiceprintPanel domain={d.domain} />}
        </div>
        <div>
          {rec && !available && <VoiceprintRecord domain={d.domain} />}
          {rec && <DetailsPanel rec={rec} owner={owner} you={!!mine} />}
          {!rec && <div className="panel"><h3>Never registered</h3><p className="hint">Nobody has held {d.domain} yet.</p></div>}
        </div>
      </div>
    </div>
  )
}

function NeedWallet() {
  const w = useWallet()
  const { name = '' } = useParams()
  return (
    <div className="stack">
      <p className="hint">{w.status === 'locked' ? 'Unlock your wallet to register this name.' : 'You need a wallet to register a name. It is created in this browser.'}</p>
      <Link to={`/wallet?next=${encodeURIComponent(`/name/${name}`)}`} className="btn primary" data-testid="need-wallet"><WalletIcon size={16} /> {w.status === 'locked' ? 'Unlock wallet' : 'Create wallet'}</Link>
    </div>
  )
}

function RegisterPanel({ d }: { d: ParsedDomain }) {
  const w = useWallet()
  const a = useAction()
  const [draft, setDraft] = useState<{ draft: Draft; pending: PendingName } | null>(null)
  const wallet = w.status === 'unlocked' ? w.wallet : null
  return (
    <div className="panel">
      <h3>Register {d.domain}</h3>
      <p className="hint">Step 1 of 2: reserve the name with a sealed commitment. After 12 blocks you complete the registration. {VC(NAME_LOCKED_AMOUNT)} stays locked in the name while you hold it.</p>
      {d.parent && <Alert kind="info">Subdomains can only be created by the holder of {d.parent.replace(/^dns:/, '')}.</Alert>}
      {!wallet ? <NeedWallet /> : draft ? (
        <Review draft={draft.draft} label="Reserve name" busy={a.busy} onCancel={() => setDraft(null)} onConfirm={() => a.run(async () => {
          await wallet.commitRegister(draft.draft, draft.pending)
          setDraft(null)
          await w.refresh()
        })} />
      ) : (
        <div className="stack">
          <div className="line"><span className="k">Your balance</span><span className="mono">{VC(wallet.balance.confirmed + wallet.balance.unconfirmed)}</span></div>
          <button className="btn primary lg" disabled={a.busy} data-testid="reserve" onClick={() => a.run(async () => {
            const fee = await wallet.feeRates()
            setDraft(await wallet.draftRegister(d.domain, wallet.initialDomainValue(), fee.normal))
          })}>{a.busy ? <Spinner /> : <Lock size={16} />} Reserve {d.domain}</button>
        </div>
      )}
      {a.error && <Alert>{a.error}</Alert>}
    </div>
  )
}

function PendingPanel({ p }: { p: PendingName }) {
  const w = useWallet()
  const a = useAction()
  const [draft, setDraft] = useState<Draft | null>(null)
  const wallet = w.wallet!
  const wait = wallet.revealWait(p)
  if (p.revealTxid) {
    return (
      <div className="panel" data-testid="pending">
        <h3><Clock size={16} /> Registration sent</h3>
        <p className="hint">Waiting for the next block to confirm it.</p>
        <Mono value={p.revealTxid} n={10} />
      </div>
    )
  }
  return (
    <div className="panel" data-testid="pending">
      <h3>Step 2 of 2: complete the registration</h3>
      {wait === Infinity ? <p className="hint">Waiting for the reservation to show up…</p>
        : wait > 0 ? <p className="hint" data-testid="reveal-wait">Reserved. {wait} more block{wait === 1 ? '' : 's'} to go (about {Math.ceil((wait * (w.net?.blockSeconds ?? 600)) / 60)} minutes). You can close this page.</p>
        : <p className="hint">Ready. Publishing the name makes it yours for a year.</p>}
      <div className="line"><span className="k">Reservation</span><Mono value={p.newTxid} n={10} /></div>
      {wait === 0 && (draft ? (
        <Review draft={draft} label="Register name" busy={a.busy} onCancel={() => setDraft(null)} onConfirm={() => a.run(async () => {
          await wallet.commitReveal(p, draft)
          setDraft(null)
          await w.refresh()
        })} />
      ) : (
        <button className="btn primary lg" data-testid="reveal" disabled={a.busy} onClick={() => a.run(async () => {
          const fee = await wallet.feeRates()
          setDraft(wallet.draftReveal(p, fee.normal))
        })}>{a.busy ? <Spinner /> : <Check size={16} />} Complete registration</button>
      ))}
      {a.error && <Alert>{a.error}</Alert>}
    </div>
  )
}

function HiddenPanel({ check }: { check: NonNullable<NameWire['subdomain']> }) {
  return (
    <div className="panel" data-testid="hidden-panel">
      <h3>Not resolved</h3>
      <p style={{ color: '#b45309', fontWeight: 600 }}>{check.status === 'unknown' ? `Its parent could not be checked (${'error' in check ? check.error : ''}), so it is not resolved.` : hiddenReason(check)}</p>
      <p className="hint">The name is still on chain and its holder can still renew it. This site, the wallet and the gateway resolve nothing from it.</p>
    </div>
  )
}

function RecordPanel({ rec, owner }: { rec: NameWire; owner: string | null }) {
  let pay = '', vi = ''
  try { const id = parseVoiceID(hexToBytes(rec.value)); pay = id.addr.vc ?? ''; vi = id.vi ?? '' } catch { /* not a VoiceID value */ }
  const domain = rec.name.replace(/^dns:/, '')
  return (
    <div className="panel">
      <h3>Records</h3>
      <p className="hint">What {domain} resolves to. Apps should treat it as data from the holder, not as a verified claim.</p>
      <div className="records">
        <div className="record"><div className="k">Payment address</div><div className="v" data-testid="record-pay">{pay || '—'}</div></div>
        <div className="record"><div className="k">Voiceprint</div><div className="v">{vi ? <Link to={`/voiceid/${domain}`}>vi:{vi.slice(0, 16)}…</Link> : '—'}</div></div>
        <div className="record"><div className="k">Holder</div><div className="v">{owner ?? '—'}</div></div>
      </div>
    </div>
  )
}

function DetailsPanel({ rec, owner, you }: { rec: NameWire; owner: string | null; you: boolean }) {
  const w = useWallet()
  const e = w.net ? expiry(rec.height, w.tip, w.net) : null
  return (
    <div className="panel">
      <h3>Details</h3>
      <div className="stack" style={{ marginTop: 12 }}>
        <div className="line"><span className="k">Holder</span>{owner ? <Mono value={owner} n={8} /> : '—'}{you && <span className="badge you">You</span>}</div>
        <div className="line"><span className="k">Last update</span><Link className="mono" to={`/explorer/tx/${rec.txid}`}>block {rec.height}</Link></div>
        <div className="line"><span className="k"><CalendarClock size={14} /> Expires</span><span data-testid="expiry">{e ? (e.expired ? 'Expired' : `${formatCountdown(e)}, block ${e.expiresAtHeight}`) : '—'}</span></div>
        <div className="line"><span className="k">Value</span><span className="mono small" style={{ wordBreak: 'break-all' }}>{safeText(rec.value)}</span></div>
      </div>
    </div>
  )
}

function safeText(hex: string) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(hexToBytes(hex)) || '(empty)' } catch { return `${hex.length / 2} bytes` }
}

function ManagePanel({ name }: { name: string }) {
  const w = useWallet()
  const wallet = w.wallet!
  const a = useAction()
  const n = wallet.ownedName(name)!
  const [pay, setPay] = useState(() => { try { return parseVoiceID(n.value).addr.vc ?? '' } catch { return '' } })
  const [to, setTo] = useState('')
  const [draft, setDraft] = useState<{ d: Draft; label: string } | null>(null)
  if (!n.confirmed) return null

  const prepare = (label: string, make: (fee: bigint) => Draft) => a.run(async () => {
    const fee = await wallet.feeRates()
    setDraft({ d: make(fee.normal), label })
  })

  return (
    <div className="panel">
      <h3>Manage</h3>
      <p className="hint">Each change is a name_update and also renews the name for a year.</p>
      {draft ? (
        <Review draft={draft.d} label={draft.label} busy={a.busy} onCancel={() => setDraft(null)} onConfirm={() => a.run(async () => {
          await wallet.broadcast(draft.d)
          setDraft(null)
          await w.refresh()
        })} />
      ) : (
        <div className="stack">
          <button className="btn" data-testid="renew" onClick={() => prepare('Renew', (f) => wallet.draftRenew(name, f))}><RefreshCw size={16} /> Renew for a year</button>
          <label className="small muted">Payment address</label>
          <div className="row">
            <input className="input" value={pay} onChange={(e) => setPay(e.target.value.trim())} placeholder={wallet.receiveKey().address} data-testid="pay-input" />
            <button className="btn" data-testid="save-pay" disabled={!pay || !w.net || !isValidAddress(pay, w.net)} onClick={() => prepare('Save', (f) => {
              const id = parseVoiceID(n.value)
              id.addr.vc = pay
              return wallet.draftSetValue(name, serializeVoiceID(id), f)
            })}>Save</button>
          </div>
          <label className="small muted">Transfer to</label>
          <div className="row">
            <input className="input" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder="Voicecoin address" data-testid="transfer-input" />
            <button className="btn danger" disabled={!to || !w.net || !isValidAddress(to, w.net)} onClick={() => prepare('Transfer', (f) => wallet.draftTransfer(name, to, f))}><Send size={16} /> Transfer</button>
          </div>
        </div>
      )}
      {a.error && <Alert>{a.error}</Alert>}
    </div>
  )
}
