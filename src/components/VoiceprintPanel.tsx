import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AudioLines, Check, Clock, Link2, Upload } from 'lucide-react'
import type { Draft } from '../core/builder'
import type { PendingName, VoiceIDView } from '../core/wallet'
import { ATTRIBUTION_TEXT, checkEmbedding, modelForTemplate, parseInscription, parseVoiceID, type Attribution, type Mark } from '../core/voiceprint'
import { NAME_LOCKED_AMOUNT } from '../core/networks'
import { parseDomain } from '../core/names'
import { useWallet } from '../state/wallet'
import { Review } from './Review'
import { Alert, Mono, Spinner, VC, useAction } from './ui'
import { readVoiceID } from '../lib/voiceid'
import { useT, type T } from '../i18n'

// Publishing a voiceprint from a name you hold, in three transactions:
//   1. reserve vi:<hash> (name_new), 2. publish it after 12 blocks (name_firstupdate),
//   3. point the domain's VoiceID at it (name_update).
// The consent screen follows the wallet app (voicecoin-wallet src/ui/app.ts consent()):
// four acknowledgements, then whose voice it is. Own / permission are signed by the key
// that holds the domain; the browser never computes a voiceprint, it takes a template file.

export const ACKS = [
  'It will be public and permanent.',
  'It cannot be deleted, by me or by anyone. Letting the name expire does not remove it from block history.',
  'This does not prove I am human, and it does not prove who spoke.',
  'Anyone can use it to make speech that sounds like this voice.',
]

/** Attribution in words, as in the wallet app. */
export function attributionText(a: Attribution, domain: string, t: T = (en, v) => en.replace(/\{(\w+)\}/g, (m, k: string) => String(v?.[k] ?? m))): string {
  if (a === 'SELF_PUBLISHED') return t('Signed by the current holder of {name}, who declared it is their own voice.', { name: domain })
  if (a === 'PERMISSION_DECLARED') return t("Permission declared by {name}: the current holder of {name} signed that it is someone else's voice and that they have the person's or family's permission.", { name: domain })
  if (a === 'OWNER_SIGNED') return t('Signed by the current holder of {name}. No declaration of whose it is.', { name: domain })
  return t(ATTRIBUTION_TEXT[a])
}

/** Shown to everyone: which voiceprint the name points to, checked in this browser. */
export function VoiceprintRecord({ domain }: { domain: string }) {
  const w = useWallet()
  const t = useT()
  const [view, setView] = useState<VoiceIDView | null>(null)
  const [err, setErr] = useState('')
  const wallet = w.wallet
  // No wallet open: the same check, read-only through the connected node.
  const reader = !wallet && w.backend && w.online ? w.backend : null
  useEffect(() => {
    if (!wallet && !reader) return
    let live = true
    const look = wallet ? wallet.voiceID(domain) : readVoiceID(reader!, reader!.network, domain)
    look.then((v) => { if (live) { setView(v); setErr('') } }).catch((e) => live && setErr((e as Error).message))
    return () => { live = false }
  }, [wallet, reader, domain, w.tip, w.version])
  if (!wallet && !reader) return null
  if (err) return <Alert kind="warn">{err}</Alert>
  if (!view?.vi) return null
  const vp = view.voiceprint
  return (
    <div className="panel" data-testid="vp-record">
      <h3><AudioLines size={16} /> {t('Voiceprint')}</h3>
      <div className="line"><span className="k">{t('Inscription')}</span><Mono value={`vi:${view.vi}`} n={10} /></div>
      {view.error && <Alert kind="warn">{view.error}</Alert>}
      {vp && <p data-testid="vp-attribution" data-attribution={vp.attribution}>{attributionText(vp.attribution, view.domain, t)}</p>}
      {view.inscription?.attribution && <p data-testid="vp-attribution" data-attribution={view.inscription.attribution}>{attributionText(view.inscription.attribution, view.domain, t)}</p>}
      <p className="faint small">{t("Checked in this browser against the name's current holder. Voicecoin does not judge whose voice this is.")}</p>
      <Link to={`/voiceid/${domain}`} className="small">{t('VoiceID lookup')}</Link>
    </div>
  )
}

/** Shown to the holder of the domain. */
export function VoiceprintPanel({ domain }: { domain: string }) {
  const w = useWallet()
  const t = useT()
  const wallet = w.wallet!
  const a = useAction()
  const [draft, setDraft] = useState<{ d: Draft; label: string; go(d: Draft): Promise<unknown> } | null>(null)
  const [open, setOpen] = useState(false)
  const [template, setTemplate] = useState<Uint8Array | null>(null)
  const [fileErr, setFileErr] = useState('')
  const [acks, setAcks] = useState<boolean[]>(ACKS.map(() => false))
  const [mark, setMark] = useState<Mark | null>(null)
  const pendingRef = useRef<PendingName | null>(null) // made in step 1's preview, saved on broadcast

  const dns = parseDomain(domain).name
  const owned = wallet.ownedName(dns)
  let linked = ''
  try { linked = owned ? (parseVoiceID(owned.value).vi ?? '') : '' } catch { /* not a VoiceID value */ }

  // Step 2: reserved voiceprints for this domain.
  const pending = wallet.pending.filter((p) => p.kind === 'voiceprint' && p.linkDomain === domain)
  // Step 3: published voiceprints made for this domain that it does not point to yet.
  const unlinked = wallet.names.filter((n) => {
    if (!n.name.startsWith('vi:') || !n.confirmed || n.name.slice(3) === linked) return false
    try { return parseInscription(n.value).domain === domain } catch { return false }
  })

  const prepare = (label: string, make: (fee: bigint) => Draft | Promise<Draft>, go: (d: Draft) => Promise<unknown>) => a.run(async () => {
    const fee = await wallet.feeRates()
    setDraft({ d: await make(fee.normal), label, go })
  })

  const reset = () => { setOpen(false); setTemplate(null); setAcks(ACKS.map(() => false)); setMark(null); setFileErr('') }

  const onFile = async (f: File | undefined) => {
    setTemplate(null); setFileErr('')
    if (!f) return
    const bytes = new Uint8Array(await f.arrayBuffer())
    try { checkEmbedding(modelForTemplate(bytes), bytes); setTemplate(bytes) } catch (e) { setFileErr((e as Error).message) }
  }

  const ready = !!template && acks.every(Boolean) && !!mark

  return (
    <div className="panel" data-testid="vp-panel">
      <h3><AudioLines size={16} /> {t('Voiceprint')}</h3>

      {draft ? (
        <Review draft={draft.d} label={draft.label} busy={a.busy} onCancel={() => setDraft(null)} onConfirm={() => a.run(async () => {
          await draft.go(draft.d)
          setDraft(null)
          reset()
          await w.refresh()
        })} />
      ) : (
        <div className="stack">
          {pending.map((p) => {
            const wait = wallet.revealWait(p)
            return (
              <div className="stack" key={p.name} data-testid="vp-pending">
                <div className="line"><span className="k">{t('Reserved')}</span><Mono value={p.name} n={10} /></div>
                {p.revealTxid ? <p className="hint"><Clock size={14} /> {t('Published, waiting for the next block.')}</p>
                  : wait === Infinity ? <p className="hint">{t('Waiting for the reservation to show up…')}</p>
                  : wait > 0 ? <p className="hint" data-testid="vp-wait">{wait === 1 ? t('1 more block before it can be published.') : t('{n} more blocks before it can be published.', { n: wait })}</p>
                  : <button className="btn primary" data-testid="vp-reveal" disabled={a.busy} onClick={() => prepare(t('Publish voiceprint'), (f) => wallet.draftReveal(p, f), (d) => wallet.commitReveal(p, d))}><Check size={16} /> {t('Publish voiceprint (step 2 of 3)')}</button>}
              </div>
            )
          })}

          {unlinked.map((n) => (
            <div className="stack" key={n.name} data-testid="vp-unlinked">
              <div className="line"><span className="k">{t('Published')}</span><Mono value={n.name} n={10} /></div>
              <button className="btn primary" data-testid="vp-link" disabled={a.busy} onClick={() => prepare(t('Show on {name}', { name: domain }), (f) => wallet.draftLinkVoiceprint(domain, n.name, f), (d) => wallet.broadcast(d))}><Link2 size={16} /> {t('Show it on {name} (step 3 of 3)', { name: domain })}</button>
            </div>
          ))}

          {!open ? (
            <>
              <p className="hint">{linked ? t('{name} points to a voiceprint. Publishing a new one and showing it replaces the pointer; the old inscription stays on chain.', { name: domain }) : t('Publish a voiceprint and show it on {name}. It takes three transactions and about 12 blocks.', { name: domain })}</p>
              <button className="btn" data-testid="vp-start" onClick={() => setOpen(true)}><Upload size={16} /> {t('Publish a voiceprint')}</button>
            </>
          ) : (
            <div className="stack" role="group" aria-label={t('Consent')}>
              <label className="small muted" htmlFor="vp-file">{t('Template file')}</label>
              <input id="vp-file" type="file" data-testid="vp-file" onChange={(e) => onFile(e.target.files?.[0])} />
              <p className="faint small">{t('A precomputed template (192 bytes, ECAPA-TDNN int8). This site does not compute voiceprints.')}</p>
              {fileErr && <Alert>{fileErr}</Alert>}

              <h4 style={{ margin: '12px 0 0' }}>{t('Before you publish')}</h4>
              <p className="hint">{t('A voiceprint is biometric data. Read each line and tick it.')}</p>
              {ACKS.map((ack, i) => (
                <label className="check" key={i}><input type="checkbox" data-testid={`vp-ack-${i}`} checked={acks[i]} onChange={(e) => setAcks(acks.map((x, j) => (j === i ? e.target.checked : x)))} /> {t(ack)}</label>
              ))}
              <fieldset className="whose" style={{ border: 0, padding: 0, margin: '8px 0 0' }}>
                <legend className="small muted">{t('Whose voice is this?')}</legend>
                <label className="check"><input type="radio" name="vp-whose" data-testid="vp-self" checked={mark === 'self'} onChange={() => setMark('self')} /> {t('This is my own voice (sets the self-published flag, signed by the key that holds {name}).', { name: domain })}</label>
                <label className="check"><input type="radio" name="vp-whose" data-testid="vp-permission" checked={mark === 'permission'} onChange={() => setMark('permission')} /> {t("This is someone else's voice; I have their or their family's permission (sets the permission flag, signed by the key that holds {name}).", { name: domain })}</label>
                <label className="check"><input type="radio" name="vp-whose" data-testid="vp-none" checked={mark === 'none'} onChange={() => setMark('none')} /> {t('Neither, or I do not say (no flag).')}</label>
              </fieldset>
              <p className="hint">{t('{amount} stays locked in the inscription while it is held, plus network fees for three transactions.', { amount: VC(NAME_LOCKED_AMOUNT) })}</p>
              <div className="row">
                <button className="btn primary" data-testid="vp-reserve" disabled={!ready || a.busy} onClick={() => prepare(t('Reserve voiceprint'), async (f) => {
                  const prep = wallet.prepareVoiceprint(template!, domain, mark!)
                  const x = await wallet.draftRegister(prep.name, prep.value, f, 'voiceprint', domain)
                  pendingRef.current = { ...x.pending, label: 'Voiceprint' }
                  return x.draft
                }, (d) => wallet.commitRegister(d, pendingRef.current!))}>{a.busy ? <Spinner /> : <Check size={16} />} {t('Reserve (step 1 of 3)')}</button>
                <button className="btn ghost" onClick={reset}>{t('Cancel')}</button>
              </div>
              {!ready && <p className="faint small">{t('Choose a template, tick every line and say whose voice it is.')}</p>}
            </div>
          )}
        </div>
      )}
      {a.error && <Alert>{a.error}</Alert>}
    </div>
  )
}

