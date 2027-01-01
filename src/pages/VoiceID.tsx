import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AudioLines, Search } from 'lucide-react'
import { parseDomain } from '../core/names'
import { api } from '../lib/gateway'
import { Alert, Mono, NameText, Spinner } from '../components/ui'
import { useT } from '../i18n'

interface Resolved { [k: string]: unknown }

// Reads the node's voice_resolve: name -> vi:<hash> -> template, with the attribution the
// node computes against the name's current holder. Voicecoin records; it does not certify.
export function VoiceIDPage() {
  const { domain = '' } = useParams()
  const navigate = useNavigate()
  const t = useT()
  const [q, setQ] = useState(domain)
  const [res, setRes] = useState<Resolved | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setQ(domain); setRes(null); setError('')
    if (!domain) return
    let d: string
    try { d = parseDomain(domain).domain } catch (e) { setError((e as Error).message); return }
    setBusy(true)
    api<Resolved>(`/voice/resolve/${encodeURIComponent(d)}`).then(setRes).catch((e) => setError(e.message)).finally(() => setBusy(false))
  }, [domain])
  return (
    <div className="page container">
      <div className="page-head"><div><h1><AudioLines size={26} /> {t('VoiceID lookup')}</h1><p>{t('Which voiceprint a .voice name points to, and whether its current holder signed it.')}</p></div></div>
      <form className="searchbox" style={{ margin: 0, maxWidth: 'none' }} onSubmit={(e) => { e.preventDefault(); if (q.trim()) navigate(`/voiceid/${encodeURIComponent(q.trim().toLowerCase())}`) }}>
        <div className="field"><Search size={22} className="lead-icon" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="alice.voice" aria-label={t('Name')} /><button className="btn primary lg">{t('Resolve')}</button></div>
      </form>
      <div style={{ marginTop: 24 }}>
        {busy && <div className="row muted"><Spinner /> {t('Resolving…')}</div>}
        {error && <Alert>{error}</Alert>}
        {res && (
          <div className="panel" data-testid="voiceid">
            <h3><NameText name={String(res.domain ?? domain)} /></h3>
            <div className="stack" style={{ marginTop: 12 }}>
              {Object.entries(res).filter(([k]) => k !== 'template' && k !== 'embedding').map(([k, v]) => (
                <div className="line" key={k}><span className="k">{k}</span>{typeof v === 'string' && v.length > 40 ? <Mono value={v} n={12} /> : <span className="mono small">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</span>}</div>
              ))}
            </div>
            <p className="faint small" style={{ marginTop: 16 }}>{t('Voicecoin does not judge whose voice this is. A signature only shows that the current holder of the name published it.')}</p>
          </div>
        )}
      </div>
    </div>
  )
}
