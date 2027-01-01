import { useState, type ReactNode } from 'react'
import type { Draft } from '../core/builder'
import { checkDraftFee } from '../lib/feeguard'
import { Alert, VC } from './ui'
import { useT } from '../i18n'

/**
 * Renders the confirm button(s) via `children(ok)`; when the fee looks too high it first
 * asks for an explicit second confirmation and passes ok=false until it is given.
 */
export function FeeConfirm({ draft, children }: { draft: Pick<Draft, 'fee' | 'sent'>; children: (ok: boolean) => ReactNode }) {
  const c = checkDraftFee(draft)
  const t = useT()
  const [ack, setAck] = useState(false)
  if (!c.needsConfirm) return <>{children(true)}</>
  return (
    <>
      <Alert kind="warn">
        <span data-testid="fee-warning">{t('High fee: {fee}.', { fee: VC(draft.fee) })} {c.reason} {t('A node you do not control can quote fees like this.')}</span>
        <label className="check" style={{ marginTop: 8 }}>
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="fee-ack" /> {t('I checked the fee and want to pay {fee}', { fee: VC(draft.fee) })}
        </label>
      </Alert>
      {children(ack)}
    </>
  )
}
