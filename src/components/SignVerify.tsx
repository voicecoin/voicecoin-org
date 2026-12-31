import { useState } from 'react'
import { Link } from 'react-router-dom'
import { PenLine, ShieldCheck } from 'lucide-react'
import { signMessageB64, verifyMessage, verifyVoiceprint, type VoiceprintCheck } from '../lib/offline'
import { useWallet } from '../state/wallet'
import { Alert } from './ui'
import { useT, type T } from '../i18n'
import { errorText } from '../lib/i18n-core'

/** Sign a message with the wallet's receive key. Runs in the browser; no node needed. */
export function SignPanel() {
  const w = useWallet()
  const wallet = w.wallet!
  const key = wallet.receiveKey()
  const t = useT()
  const [msg, setMsg] = useState('')
  const [sig, setSig] = useState('')
  return (
    <div className="panel" data-testid="sign-panel">
      <h3><PenLine size={16} /> {t('Sign a message')}</h3>
      <p className="hint">{t('Proves you hold')} <span className="mono small">{key.address}</span>. {t('Done in this browser, no node needed.')} <Link to="/verify">{t('Verify a signature')}</Link></p>
      <div className="stack">
        <textarea className="textarea" rows={2} value={msg} onChange={(e) => { setMsg(e.target.value); setSig('') }} placeholder={t('Message')} data-testid="sign-message" />
        <button className="btn" disabled={!msg} data-testid="sign" onClick={() => setSig(signMessageB64(msg, wallet.account.privateKey(key.chain, key.index)))}>{t('Sign')}</button>
        {sig && <div className="line"><span className="k">{t('Signature')}</span><span className="mono small" style={{ wordBreak: 'break-all' }} data-testid="signature">{sig}</span></div>}
      </div>
    </div>
  )
}

/** Verify a signed message: address + message + signature. Works with no wallet and no node. */
export function VerifyMessagePanel({ initial }: { initial?: { address?: string; message?: string; signature?: string } }) {
  const w = useWallet()
  const [address, setAddress] = useState(initial?.address ?? '')
  const [message, setMessage] = useState(initial?.message ?? '')
  const [signature, setSignature] = useState(initial?.signature ?? '')
  const [res, setRes] = useState<ReturnType<typeof verifyMessage> | null>(null)
  const t = useT()
  return (
    <div className="panel" data-testid="verify-message">
      <h3><ShieldCheck size={16} /> {t('Verify a message')}</h3>
      <div className="stack">
        <input className="input" value={address} onChange={(e) => { setAddress(e.target.value); setRes(null) }} placeholder={t('{net} address', { net: w.net.label })} data-testid="verify-address" />
        <textarea className="textarea" rows={2} value={message} onChange={(e) => { setMessage(e.target.value); setRes(null) }} placeholder={t('Message')} data-testid="verify-text" />
        <input className="input" value={signature} onChange={(e) => { setSignature(e.target.value); setRes(null) }} placeholder={t('Signature (base64)')} data-testid="verify-signature" />
        <button className="btn" disabled={!address || !signature} data-testid="verify" onClick={() => setRes(verifyMessage(address, message, signature, w.net))}>{t('Verify')}</button>
        {res && (res.ok
          ? <Alert kind="ok"><span data-testid="verify-result">{t('Valid: signed by {address}.', { address: address.trim() })}</span></Alert>
          : <Alert><span data-testid="verify-result">{t('Not valid: {reason}', { reason: errorText(res.reason, t) })}</span></Alert>)}
      </div>
    </div>
  )
}

const attributionText = (t: T): Record<string, string> => ({
  SELF_PUBLISHED: t('Signed by the holder of the domain, marked as their own voice.'),
  PERMISSION_DECLARED: t('Signed by the holder of the domain, who declares permission to publish this voice.'),
  OWNER_SIGNED: t('Signed by the holder of the domain.'),
  UNSIGNED: t('Not signed: anyone could have published it.'),
  OTHER_DOMAIN: t('Signed for another domain.'),
  OWNER_CANNOT_SIGN: t('The given owner address type cannot sign.'),
  NOT_OWNER: t('Signed, but not by this owner address.'),
})

/** Check a voiceprint inscription against a domain and its holder's address, locally. */
export function VerifyVoiceprintPanel() {
  const w = useWallet()
  const [domain, setDomain] = useState('')
  const [value, setValue] = useState('')
  const [owner, setOwner] = useState('')
  const [res, setRes] = useState<VoiceprintCheck | null>(null)
  const [err, setErr] = useState('')
  const t = useT()
  return (
    <div className="panel" data-testid="verify-voiceprint">
      <h3><ShieldCheck size={16} /> {t('Verify a voiceprint')}</h3>
      <p className="hint">{t("Paste the vi: inscription value (hex), the .voice domain and the address that holds it. Checked with the node's rules, in this browser.")}</p>
      <div className="stack">
        <input className="input" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="alice.voice" data-testid="vp-domain" />
        <textarea className="textarea" rows={3} value={value} onChange={(e) => setValue(e.target.value)} placeholder={t('Inscription value (hex)')} data-testid="vp-value" />
        <input className="input" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder={t("Holder's {net} address", { net: w.net.label })} data-testid="vp-owner" />
        <button className="btn" disabled={!domain || !value || !owner} data-testid="vp-verify" onClick={() => {
          try { setRes(verifyVoiceprint(w.net, domain, value, owner)); setErr('') } catch (e) { setRes(null); setErr((e as Error).message) }
        }}>{t('Verify')}</button>
        {res && <Alert kind={['SELF_PUBLISHED', 'PERMISSION_DECLARED', 'OWNER_SIGNED'].includes(res.attribution) ? 'ok' : 'warn'}>
          <span data-testid="vp-result">{res.attribution}: {attributionText(t)[res.attribution] ?? ''}</span><br /><span className="mono small">{res.name}</span>
        </Alert>}
        {err && <Alert><span data-testid="vp-result">{t('Not valid: {reason}', { reason: errorText(err, t) })}</span></Alert>}
      </div>
    </div>
  )
}

export function VerifyPage() {
  const t = useT()
  return (
    <div className="page container" style={{ maxWidth: 860 }}>
      <div className="page-head"><div><h1><ShieldCheck size={26} /> {t('Verify')}</h1><p>{t('Signed messages and voiceprints, checked in this browser. No node needed.')}</p></div></div>
      <VerifyMessagePanel />
      <VerifyVoiceprintPanel />
    </div>
  )
}
