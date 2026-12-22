import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Blocks, Search } from 'lucide-react'
import { api } from '../lib/gateway'
import { useWallet } from '../state/wallet'
import { Alert, Mono, NameText, Spinner, short } from '../components/ui'

interface BlockRow { height: number; hash: string; time: number; txs: number }
const ago = (t: number) => { const s = Math.max(0, Date.now() / 1000 - t); return s < 90 ? `${Math.round(s)} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : new Date(t * 1000).toLocaleString() }

function useLoad<T>(path: string | null, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { if (!path) return; api<T>(path).then((d) => { setData(d); setError('') }).catch((e) => setError(e.message)) }, [path, ...deps]) // eslint-disable-line
  return { data, error }
}

function ExplorerSearch() {
  const [q, setQ] = useState('')
  const navigate = useNavigate()
  return (
    <form className="searchbox" style={{ margin: '0 0 24px', maxWidth: 'none' }} onSubmit={(e) => {
      e.preventDefault(); const v = q.trim().toLowerCase()
      if (/^\d+$/.test(v)) navigate(`/explorer/block/${v}`)
      else if (/^[0-9a-f]{64}$/.test(v)) navigate(`/explorer/tx/${v}`)
      else if (v) navigate(`/name/${v}`)
    }}>
      <div className="field"><Search size={20} className="lead-icon" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Block height, transaction id or name" aria-label="Search the chain" /></div>
    </form>
  )
}

export function Explorer() {
  const w = useWallet()
  const blocks = useLoad<BlockRow[]>('/blocks?limit=15', [w.tip])
  const names = useLoad<{ name: string; height: number }[]>('/names/recent', [w.tip])
  return (
    <div className="page container">
      <div className="page-head"><div><h1><Blocks size={26} /> Explorer</h1><p>Voicecoin {w.net?.label} · height {w.tip.toLocaleString()}</p></div></div>
      <ExplorerSearch />
      <div className="two-col">
        <div className="panel">
          <h3>Latest blocks</h3>
          {blocks.error && <Alert>{blocks.error}</Alert>}
          {!blocks.data ? <Spinner /> : (
            <table className="xp-table" data-testid="blocks"><thead><tr><th>Height</th><th>Hash</th><th>Txs</th><th>Time</th></tr></thead>
              <tbody>{blocks.data.map((b) => <tr key={b.hash}><td><Link to={`/explorer/block/${b.height}`}>{b.height}</Link></td><td className="mono">{short(b.hash, 8)}</td><td>{b.txs}</td><td className="muted">{ago(b.time)}</td></tr>)}</tbody></table>
          )}
        </div>
        <div className="panel">
          <h3>Recently registered names</h3>
          {names.error && <Alert>{names.error}</Alert>}
          {!names.data ? <Spinner /> : names.data.length === 0 ? <p className="hint">None yet.</p> : (
            <div className="stack" style={{ marginTop: 12 }} data-testid="recent-names">{names.data.map((n) => <Link key={n.name} to={`/name/${n.name.slice(4)}`} className="line"><NameText name={n.name} /><span className="faint small">block {n.height}</span></Link>)}</div>
          )}
        </div>
      </div>
    </div>
  )
}

interface BlockFull { height: number; hash: string; time: number; prev: string | null; next: string | null; size: number; tx: string[] }
export function ExplorerBlock() {
  const { id = '' } = useParams()
  const { data, error } = useLoad<BlockFull>(`/block/${id}`, [])
  if (error) return <div className="page container"><Alert>{error}</Alert></div>
  if (!data) return <div className="page container"><Spinner /></div>
  return (
    <div className="page container">
      <div className="page-head"><div><h1>Block {data.height}</h1><p>{new Date(data.time * 1000).toLocaleString()} · {data.size.toLocaleString()} bytes</p></div>
        <div className="row">{data.prev && <Link className="btn sm" to={`/explorer/block/${data.height - 1}`}>← {data.height - 1}</Link>}{data.next && <Link className="btn sm" to={`/explorer/block/${data.height + 1}`}>{data.height + 1} →</Link>}</div></div>
      <div className="panel"><div className="line"><span className="k">Hash</span><Mono value={data.hash} /></div>
        <h3 style={{ marginTop: 20 }}>{data.tx.length} transaction{data.tx.length === 1 ? '' : 's'}</h3>
        <div className="stack" style={{ marginTop: 12 }}>{data.tx.map((t) => <Link key={t} to={`/explorer/tx/${t}`} className="mono small">{t}</Link>)}</div>
      </div>
    </div>
  )
}

interface TxOut { value: number; n: number; scriptPubKey: { address?: string; type: string; nameOp?: { op: string; name?: string } } }
interface TxFull { txid: string; blockhash?: string; confirmations?: number; vin: { txid?: string; vout?: number; coinbase?: string }[]; vout: TxOut[] }
export function ExplorerTx() {
  const { txid = '' } = useParams()
  const w = useWallet()
  const { data, error } = useLoad<TxFull>(`/tx/${txid}`, [w.tip])
  if (error) return <div className="page container"><Alert>{error}</Alert></div>
  if (!data) return <div className="page container"><Spinner /></div>
  return (
    <div className="page container">
      <div className="page-head"><div><h1>Transaction</h1><p>{data.confirmations ? `${data.confirmations} confirmation${data.confirmations === 1 ? '' : 's'}` : 'In the mempool'}</p></div></div>
      <div className="panel"><div className="line"><span className="k">Txid</span><Mono value={data.txid} /></div></div>
      <div className="two-col">
        <div className="panel"><h3>Inputs</h3><div className="stack" style={{ marginTop: 12 }}>
          {data.vin.map((i, k) => i.coinbase ? <span key={k} className="muted">New coins (block reward)</span> : <Link key={k} to={`/explorer/tx/${i.txid}`} className="mono small">{short(i.txid!, 10)}:{i.vout}</Link>)}
        </div></div>
        <div className="panel"><h3>Outputs</h3><div className="stack" style={{ marginTop: 12 }} data-testid="tx-outputs">
          {data.vout.map((o) => (
            <div key={o.n} className="line">
              <span>{o.scriptPubKey.nameOp ? <><span className="badge premium">{o.scriptPubKey.nameOp.op}</span> {o.scriptPubKey.nameOp.name && <NameText name={o.scriptPubKey.nameOp.name} />}</> : <span className="mono small">{o.scriptPubKey.address ? short(o.scriptPubKey.address, 10) : o.scriptPubKey.type}</span>}</span>
              <span className="mono">{o.value} VC</span>
            </div>
          ))}
        </div></div>
      </div>
    </div>
  )
}
