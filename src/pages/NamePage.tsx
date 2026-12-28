import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CalendarClock, Check, Clock, Lock, RefreshCw, Send, Wallet as WalletIcon } from 'lucide-react'
import { parseDomain, expiry, type ParsedDomain } from '../core/names'
import { countdownText } from '../lib/i18n-core'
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
import { useT } from '../i18n'

export function NamePage() {
  const { name: param = '' } = useParams()
  const w = useWallet()
  const t = useT()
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
  if (!d || rec === undefined) return <div className="page container"><div className="row muted"><Spinner /> {t('Loading…')}</div></div>

  const wallet = w.status === 'unlocked' ? w.wallet : null
  const pending = wallet?.pending.find((p) => p.name === d.name)
  const mine = wallet?.ownedName(d.name)
  const available = !rec || rec.expired
  const owner = rec && w.net ? scriptToAddress(addressScript(hexToBytes(rec.script)), w.net) : null

  return (
    <div className="page container">
      <div className="name-hero">
        <Avatar seed={d.name} size={84} className="av" />
        <div style={{ minWidth: 0 }}>
          <h1 data-testid="name-title"><NameText name={d.name} /></h1>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {pending && !pending.revealTxid && <span className="badge warn" data-testid="name-status">{t('Reserved')}</span>}
            {pending?.revealTxid && !mine?.confirmed && <span className="badge warn" data-testid="name-status">{t('Registering')}</span>}
            {!pending && available && <span className="badge ok" data-testid="name-status">{t('Available')}</span>}
            {!available && !pending && <span className="badge taken" data-testid="name-status">{t('Registered')}</span>}
            {mine && <span className="badge you">{t('You')}</span>}
          </div>
        </div>
      </div>

      <div className="two-col">
        <div>
          {pending ? <PendingPanel p={pending} /> : available ? <RegisterPanel d={d} /> : <RecordPanel rec={rec!} owner={owner} />}
          {mine && !pending && <ManagePanel name={d.name} />}
          {mine?.confirmed && !pending && !d.parent && <VoiceprintPanel domain={d.domain} />}
        </div>
        <div>
          {rec && !available && <VoiceprintRecord domain={d.domain} />}
          {rec && <DetailsPanel rec={rec} owner={owner} you={!!mine} />}
          {!rec && <div className="panel"><h3>{t('Never registered')}</h3><p className="hint">{t('Nobody has held {name} yet.', { name: d.domain })}</p></div>}
        </div>
      </div>
    </div>
  )
}

function NeedWallet() {
  const w = useWallet()
  const t = useT()
  const { name = '' } = useParams()
  return (
    <div className="stack">
      <p className="hint">{w.status === 'locked' ? t('Unlock your wallet to register this name.') : t('You need a wallet to register a name. It is created in this browser.')}</p>
      <Link to={`/wallet?next=${encodeURIComponent(`/name/${name}`)}`} className="btn primary" data-testid="need-wallet"><WalletIcon size={16} /> {w.status === 'locked' ? t('Unlock wallet') : t('Create wallet')}</Link>
    </div>
  )
}

function RegisterPanel({ d }: { d: ParsedDomain }) {
  const w = useWallet()
  const t = useT()
  const a = useAction()
  const [draft, setDraft] = useState<{ draft: Draft; pending: PendingName } | null>(null)
  const wallet = w.status === 'unlocked' ? w.wallet : null
  return (
    <div className="panel">
      <h3>{t('Register {name}', { name: d.domain })}</h3>
      <p className="hint">{t('Step 1 of 2: reserve the name with a sealed commitment. After 12 blocks you complete the registration. {amount} stays locked in the name while you hold it.', { amount: VC(NAME_LOCKED_AMOUNT) })}</p>
      {d.parent && <Alert kind="info">{t('Subdomains can only be created by the holder of {name}.', { name: d.parent.replace(/^dns:/, '') })}</Alert>}
      {!wallet ? <NeedWallet /> : draft ? (
        <Review draft={draft.draft} label={t('Reserve name')} busy={a.busy} onCancel={() => setDraft(null)} onConfirm={() => a.run(async () => {
          await wallet.commitRegister(draft.draft, draft.pending)
          setDraft(null)
          await w.refresh()
        })} />
      ) : (
        <div className="stack">
          <div className="line"><span className="k">{t('Your balance')}</span><span className="mono">{VC(wallet.balance.confirmed + wallet.balance.unconfirmed)}</span></div>
          <button className="btn primary lg" disabled={a.busy} data-testid="reserve" onClick={() => a.run(async () => {
            const fee = await wallet.feeRates()
            setDraft(await wallet.draftRegister(d.domain, wallet.initialDomainValue(), fee.normal))
          })}>{a.busy ? <Spinner /> : <Lock size={16} />} {t('Reserve {name}', { name: d.domain })}</button>
        </div>
      )}
      {a.error && <Alert>{a.error}</Alert>}
    </div>
  )
}

function PendingPanel({ p }: { p: PendingName }) {
  const w = useWallet()
  const t = useT()
  const a = useAction()
  const [draft, setDraft] = useState<Draft | null>(null)
  const wallet = w.wallet!
  const wait = wallet.revealWait(p)
  if (p.revealTxid) {
    return (
      <div className="panel" data-testid="pending">
        <h3><Clock size={16} /> {t('Registration sent')}</h3>
        <p className="hint">{t('Waiting for the next block to confirm it.')}</p>
        <Mono value={p.revealTxid} n={10} />
      </div>
    )
  }
  return (
    <div className="panel" data-testid="pending">
      <h3>{t('Step 2 of 2: complete the registration')}</h3>
      {wait === Infinity ? <p className="hint">{t('Waiting for the reservation to show up…')}</p>
        : wait > 0 ? <p className="hint" data-testid="reveal-wait">{t(wait === 1 ? 'Reserved. 1 more block to go (about {min} minutes). You can close this page.' : 'Reserved. {n} more blocks to go (about {min} minutes). You can close this page.', { n: wait, min: Math.ceil((wait * (w.net?.blockSeconds ?? 600)) / 60) })}</p>
        : <p className="hint">{t('Ready. Publishing the name makes it yours for a year.')}</p>}
      <div className="line"><span className="k">{t('Reservation')}</span><Mono value={p.newTxid} n={10} /></div>
      {wait === 0 && (draft ? (
        <Review draft={draft} label={t('Register name')} busy={a.busy} onCancel={() => setDraft(null)} onConfirm={() => a.run(async () => {
          await wallet.commitReveal(p, draft)
          setDraft(null)
          await w.refresh()
        })} />
      ) : (
        <button className="btn primary lg" data-testid="reveal" disabled={a.busy} onClick={() => a.run(async () => {
          const fee = await wallet.feeRates()
          setDraft(wallet.draftReveal(p, fee.normal))
        })}>{a.busy ? <Spinner /> : <Check size={16} />} {t('Complete registration')}</button>
      ))}
      {a.error && <Alert>{a.error}</Alert>}
    </div>
  )
}

function RecordPanel({ rec, owner }: { rec: NameWire; owner: string | null }) {
  let pay = '', vi = ''
  try { const id = parseVoiceID(hexToBytes(rec.value)); pay = id.addr.vc ?? ''; vi = id.vi ?? '' } catch { /* not a VoiceID value */ }
  const domain = rec.name.replace(/^dns:/, '')
  const t = useT()
  return (
    <div className="panel">
      <h3>{t('Records')}</h3>
      <p className="hint">{t('What {name} resolves to. Apps should treat it as data from the holder, not as a verified claim.', { name: domain })}</p>
      <div className="records">
        <div className="record"><div className="k">{t('Payment address')}</div><div className="v" data-testid="record-pay">{pay || '—'}</div></div>
        <div className="record"><div className="k">{t('Voiceprint')}</div><div className="v">{vi ? <Link to={`/voiceid/${domain}`}>vi:{vi.slice(0, 16)}…</Link> : '—'}</div></div>
        <div className="record"><div className="k">{t('Holder')}</div><div className="v">{owner ?? '—'}</div></div>
      </div>
    </div>
  )
}

function DetailsPanel({ rec, owner, you }: { rec: NameWire; owner: string | null; you: boolean }) {
  const w = useWallet()
  const t = useT()
  const e = w.net ? expiry(rec.height, w.tip, w.net) : null
  return (
    <div className="panel">
      <h3>{t('Details')}</h3>
      <div className="stack" style={{ marginTop: 12 }}>
        <div className="line"><span className="k">{t('Holder')}</span>{owner ? <Mono value={owner} n={8} /> : '—'}{you && <span className="badge you">{t('You')}</span>}</div>
        <div className="line"><span className="k">{t('Last update')}</span><Link className="mono" to={`/explorer/tx/${rec.txid}`}>{t('block {n}', { n: rec.height })}</Link></div>
        <div className="line"><span className="k"><CalendarClock size={14} /> {t('Expires')}</span><span data-testid="expiry">{e ? (e.expired ? t('Expired') : `${countdownText(e, t)}, ${t('block {n}', { n: e.expiresAtHeight })}`) : '—'}</span></div>
        <div className="line"><span className="k">{t('Value')}</span><span className="mono small" style={{ wordBreak: 'break-all' }}>{safeText(rec.value)}</span></div>
      </div>
    </div>
  )
}

function safeText(hex: string) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(hexToBytes(hex)) || '(empty)' } catch { return `${hex.length / 2} bytes` }
}

function ManagePanel({ name }: { name: string }) {
  const w = useWallet()
  const t = useT()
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
      <h3>{t('Manage')}</h3>
      <p className="hint">{t('Each change is a name_update and also renews the name for a year.')}</p>
      {draft ? (
        <Review draft={draft.d} label={draft.label} busy={a.busy} onCancel={() => setDraft(null)} onConfirm={() => a.run(async () => {
          await wallet.broadcast(draft.d)
          setDraft(null)
          await w.refresh()
        })} />
      ) : (
        <div className="stack">
          <button className="btn" data-testid="renew" onClick={() => prepare(t('Renew'), (f) => wallet.draftRenew(name, f))}><RefreshCw size={16} /> {t('Renew for a year')}</button>
          <label className="small muted">{t('Payment address')}</label>
          <div className="row">
            <input className="input" value={pay} onChange={(e) => setPay(e.target.value.trim())} placeholder={wallet.receiveKey().address} data-testid="pay-input" />
            <button className="btn" data-testid="save-pay" disabled={!pay || !w.net || !isValidAddress(pay, w.net)} onClick={() => prepare(t('Save'), (f) => {
              const id = parseVoiceID(n.value)
              id.addr.vc = pay
              return wallet.draftSetValue(name, serializeVoiceID(id), f)
            })}>{t('Save')}</button>
          </div>
          <label className="small muted">{t('Transfer to')}</label>
          <div className="row">
            <input className="input" value={to} onChange={(e) => setTo(e.target.value.trim())} placeholder={t('Voicecoin address')} data-testid="transfer-input" />
            <button className="btn danger" disabled={!to || !w.net || !isValidAddress(to, w.net)} onClick={() => prepare(t('Transfer'), (f) => wallet.draftTransfer(name, to, f))}><Send size={16} /> {t('Transfer')}</button>
          </div>
        </div>
      )}
      {a.error && <Alert>{a.error}</Alert>}
    </div>
  )
}
