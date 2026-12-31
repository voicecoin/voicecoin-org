import { Check } from 'lucide-react'
import type { Draft } from '../core/builder'
import { FeeConfirm } from './FeeConfirm'
import { Spinner, VC } from './ui'
import { useT } from '../i18n'

/** Shows a signed transaction and broadcasts it on confirm. */
export function Review({ draft, label, onConfirm, onCancel, busy }: { draft: Draft; label: string; onConfirm(): void; onCancel(): void; busy: boolean }) {
  const t = useT()
  return (
    <div className="stack" data-testid="review">
      <div className="line"><span className="k">{t('Network fee')}</span><span className="mono">{VC(draft.fee)}</span></div>
      <div className="line"><span className="k">{t('Size')}</span><span className="mono">{t('{size} vB at {rate} per vB', { size: draft.vsize, rate: draft.feeRate.toString() })}</span></div>
      <div className="row">
        <FeeConfirm draft={draft}>{(ok) => <button className="btn primary" onClick={onConfirm} disabled={busy || !ok} data-testid="confirm">{busy ? <Spinner /> : <Check size={16} />} {label}</button>}</FeeConfirm>
        <button className="btn ghost" onClick={onCancel} disabled={busy}>{t('Cancel')}</button>
      </div>
    </div>
  )
}
