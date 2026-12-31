// Limits on what a gateway can make the wallet pay. The fee rate comes from the gateway
// (estimatesmartfee), and a hostile or broken one could quote a rate that turns the change
// into fee. Two guards, applied in the site (src/core stays a verbatim copy of the wallet):
//  1. A hard cap on the quoted rate: above it the quote is refused, nothing is built.
//  2. A sanity check on the absolute fee of a built transaction: a high fee needs a second,
//     explicit confirmation before broadcast.
import { COIN } from '../core/networks'
import type { Draft } from '../core/builder'

/**
 * Highest fee rate accepted from a gateway, base units per vbyte. Same as Bitcoin Core's
 * default -maxfeerate (0.10 coin/kvB = 10 000 units/vB), the limit sendrawtransaction applies
 * itself, and 100x Voicecoin's 100 units/vB relay floor.
 */
export const MAX_FEE_RATE = 10_000n

/** A fee above this many base units always needs a second confirmation: 0.1 VC. */
export const FEE_ABS_CONFIRM = COIN / 10n
/** A fee above this share of the amount sent needs a second confirmation... */
export const FEE_PCT_CONFIRM = 5n
/** ...once it is also above 0.001 VC, so normal name operations (0.01 VC locked, ~0.0003 VC fee) do not trigger it. */
export const FEE_PCT_FLOOR = COIN / 1000n

export class FeeRateError extends Error {}

/** Validate a gateway's fee-rate quote; throws above MAX_FEE_RATE or below 1. */
export function checkFeeRate(rate: bigint): bigint {
  if (rate < 1n) throw new FeeRateError(`The node quoted a fee rate of ${rate} per vB; it must be at least 1.`)
  if (rate > MAX_FEE_RATE) throw new FeeRateError(`The node quoted ${rate} per vB, above the safety cap of ${MAX_FEE_RATE} per vB. Nothing was signed. Check your node.`)
  return rate
}

export interface FeeCheck { needsConfirm: boolean; reason: string; pct: number }

/** Does this draft's fee need a second confirmation? */
export function checkDraftFee(d: Pick<Draft, 'fee' | 'sent'>): FeeCheck {
  const pct = d.sent > 0n ? Number((d.fee * 10_000n) / d.sent) / 100 : Infinity
  if (d.fee > FEE_ABS_CONFIRM) return { needsConfirm: true, reason: `The network fee is above ${Number(FEE_ABS_CONFIRM) / 1e8} VC.`, pct }
  if (d.fee > FEE_PCT_FLOOR && d.fee * 100n > d.sent * FEE_PCT_CONFIRM) {
    return { needsConfirm: true, reason: `The network fee is ${Number.isFinite(pct) ? pct.toFixed(2) : 'more than 100'}% of the amount sent.`, pct }
  }
  return { needsConfirm: false, reason: '', pct }
}
