import { useState, type ReactNode } from 'react'
import type { Draft } from '../core/builder'
import { checkDraftFee } from '../lib/feeguard'
import { Alert, VC } from './ui'

/**
 * Renders the confirm button(s) via `children(ok)`; when the fee looks too high it first
 * asks for an explicit second confirmation and passes ok=false until it is given.
 */
export function FeeConfirm({ draft, children }: { draft: Pick<Draft, 'fee' | 'sent'>; children: (ok: boolean) => ReactNode }) {
  const c = checkDraftFee(draft)
  const [ack, setAck] = useState(false)
  if (!c.needsConfirm) return <>{children(true)}</>
  return (
    <>
      <Alert kind="warn">
        <span data-testid="fee-warning">High fee: {VC(draft.fee)}. {c.reason} A node you do not control can quote fees like this.</span>
        <label className="check" style={{ marginTop: 8 }}>
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="fee-ack" /> I checked the fee and want to pay {VC(draft.fee)}
        </label>
      </Alert>
      {children(ack)}
    </>
  )
}
