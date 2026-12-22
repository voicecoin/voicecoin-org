import { useState, type ReactNode } from 'react'
import { Check, Copy, Loader2 } from 'lucide-react'
import { formatWithTicker } from '../core/amount'

function hash(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}
export function gradientFor(seed: string) {
  const h = hash(seed)
  const a = 230 + (h % 80) // violet to magenta, the VoiceCoin range
  const b = (a + 30 + ((h >> 9) % 60)) % 360
  return `linear-gradient(135deg, hsl(${a} 75% 60%), hsl(${b} 80% 48%))`
}

export function Avatar({ seed, size = 40, className = '' }: { seed: string; size?: number; className?: string }) {
  const ch = seed.replace(/^dns:/, '').charAt(0) || '?'
  return (
    <div className={`avatar ${className}`} style={{ background: gradientFor(seed), width: size, height: size, borderRadius: size * 0.28, fontSize: size * 0.42 }} aria-hidden>
      {ch}
    </div>
  )
}

export function NameText({ name }: { name: string }) {
  const s = name.replace(/^dns:/, '')
  const i = s.lastIndexOf('.')
  if (i < 0) return <>{s}</>
  return <>{s.slice(0, i)}<span className="sfx">{s.slice(i)}</span></>
}

export const short = (v: string, n = 8) => (v.length > 2 * n + 3 ? `${v.slice(0, n)}…${v.slice(-n)}` : v)

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <button className="icon-btn" title="Copy" aria-label="Copy" onClick={async (e) => {
      e.preventDefault(); e.stopPropagation()
      await navigator.clipboard?.writeText(text).catch(() => {})
      setDone(true); setTimeout(() => setDone(false), 1200)
    }}>
      {done ? <Check size={15} /> : <Copy size={15} />}
    </button>
  )
}

export function Mono({ value, n }: { value: string; n?: number }) {
  return <span className="addr mono">{n ? short(value, n) : value}<CopyButton text={value} /></span>
}

export const VC = (v: bigint) => formatWithTicker(v)

export function Spinner({ size = 16 }: { size?: number }) {
  return <Loader2 size={size} className="spin" />
}

export function Alert({ kind = 'bad', children }: { kind?: 'bad' | 'warn' | 'ok' | 'info'; children: ReactNode }) {
  return <div className={`alert ${kind}`} role={kind === 'bad' ? 'alert' : 'status'}>{children}</div>
}

/** Runs an async action with a busy flag and an error message. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setError('')
    try { return await fn() } catch (e) { setError((e as Error).message); return undefined } finally { setBusy(false) }
  }
  return { busy, error, setError, run }
}
