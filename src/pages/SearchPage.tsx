import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, Search } from 'lucide-react'
import { parseDomain, type ParsedDomain } from '../core/names'
import { nameWire, type NameWire } from '../lib/gateway'
import { Alert, Avatar, NameText, Spinner } from '../components/ui'
import { useT } from '../i18n'

export function SearchPage() {
  const [params] = useSearchParams()
  const q = params.get('q') ?? ''
  const [input, setInput] = useState(q)
  const navigate = useNavigate()
  const t = useT()
  const [parsed, setParsed] = useState<ParsedDomain | null>(null)
  const [error, setError] = useState('')
  const [rec, setRec] = useState<NameWire | null | undefined>(undefined)

  useEffect(() => {
    setInput(q); setRec(undefined); setError(''); setParsed(null)
    if (!q) return
    let d: ParsedDomain
    try { d = parseDomain(q) } catch (e) { setError((e as Error).message); return }
    setParsed(d)
    nameWire(d.name).then(setRec).catch((e) => setError(e.message))
  }, [q])

  const available = rec === null || rec?.expired
  return (
    <div className="page container">
      <div className="page-head"><div><h1>{t('Find a name')}</h1><p>{t('Names are lower case: a-z, 0-9 and "-", ending in .voice.')}</p></div></div>
      <form className="searchbox" style={{ margin: 0, maxWidth: 'none' }} onSubmit={(e) => { e.preventDefault(); if (input.trim()) navigate(`/search?q=${encodeURIComponent(input.trim().toLowerCase())}`) }}>
        <div className="field">
          <Search size={22} className="lead-icon" />
          <input value={input} onChange={(e) => setInput(e.target.value.toLowerCase())} placeholder="yourname" aria-label={t('Name')} autoFocus />
          <span className="suffix">.voice</span>
          <button className="btn primary lg" type="submit">{t('Search')}</button>
        </div>
      </form>
      <div style={{ marginTop: 24 }}>
        {error && <Alert>{error}</Alert>}
        {parsed && rec === undefined && !error && <div className="row muted"><Spinner /> {t('Checking {name}…', { name: parsed.domain })}</div>}
        {parsed && rec !== undefined && (
          <Link to={`/name/${parsed.domain}`} className="result" data-testid="search-result">
            <Avatar seed={parsed.name} size={44} />
            <div className="meta">
              <div className="nm"><NameText name={parsed.name} /></div>
              <div className="muted small">{available ? (rec?.expired ? t('Expired: open for registration') : t('Never registered')) : t('Registered at block {n}', { n: rec!.height })}</div>
            </div>
            <span className={`badge ${available ? 'ok' : 'taken'}`} data-testid="availability">{available ? t('Available') : t('Taken')}</span>
            <ArrowRight size={18} className="muted" />
          </Link>
        )}
      </div>
    </div>
  )
}
