/**
 * voicecoin: payment URIs, BIP21 style: voicecoin:<address>?amount=1.5&label=..&message=..
 * Used by the Receive QR code and by Send's "Scan QR". The amount is decimal VC,
 * parsed with the wallet's own parseAmount, never through a JS number.
 */
import { isValidAddress } from '../core/address'
import { formatAmount, parseAmount } from '../core/amount'
import type { Network } from '../core/networks'

export const URI_SCHEME = 'voicecoin'

export interface PaymentRequest {
  address: string
  /** Base units; undefined when the URI has no amount. */
  amount?: bigint
  label?: string
  message?: string
}

export class UriError extends Error {}

/** Builds voicecoin:<address>[?amount=..&label=..&message=..]. */
export function encodeUri(req: PaymentRequest): string {
  const q: string[] = []
  if (req.amount !== undefined) {
    if (req.amount <= 0n) throw new UriError('The amount must be more than zero.')
    q.push(`amount=${formatAmount(req.amount)}`)
  }
  if (req.label) q.push(`label=${encodeURIComponent(req.label)}`)
  if (req.message) q.push(`message=${encodeURIComponent(req.message)}`)
  return `${URI_SCHEME}:${req.address}${q.length ? '?' + q.join('&') : ''}`
}

/**
 * Reads a scanned or pasted payment request: a voicecoin: URI or a bare address.
 * Throws UriError when the address is not valid on `net`, the amount is malformed,
 * or the URI has a required (req-) parameter this wallet does not understand.
 */
export function parseUri(input: string, net: Network): PaymentRequest {
  const s = input.trim()
  if (!s) throw new UriError('Empty QR code.')
  let rest = s
  const colon = s.indexOf(':')
  if (colon >= 0) {
    const scheme = s.slice(0, colon).toLowerCase()
    if (scheme !== URI_SCHEME) throw new UriError(`Not a Voicecoin payment request (${scheme}:).`)
    rest = s.slice(colon + 1).replace(/^\/\//, '')
  }
  const qi = rest.indexOf('?')
  let address = decodeURIComponent(qi >= 0 ? rest.slice(0, qi) : rest)
  // QR codes often carry bech32 in upper case (smaller alphanumeric mode).
  if (address === address.toUpperCase() && address.toLowerCase().startsWith(net.bech32Hrp + '1')) address = address.toLowerCase()
  if (!isValidAddress(address, net)) throw new UriError(`Not a valid ${net.label} address.`)
  const req: PaymentRequest = { address }
  if (qi >= 0) {
    for (const part of rest.slice(qi + 1).split('&')) {
      if (!part) continue
      const eq = part.indexOf('=')
      const key = decodeURIComponent(eq >= 0 ? part.slice(0, eq) : part).toLowerCase()
      const value = eq >= 0 ? decodeURIComponent(part.slice(eq + 1).replace(/\+/g, ' ')) : ''
      if (key === 'amount') {
        if (!/^\d*\.?\d+$|^\d+\.$/.test(value)) throw new UriError('The amount in the QR code is not a plain decimal number.')
        try { req.amount = parseAmount(value) } catch (e) { throw new UriError((e as Error).message) }
        if (req.amount <= 0n) throw new UriError('The amount must be more than zero.')
      } else if (key === 'label') req.label = value
      else if (key === 'message') req.message = value
      else if (key.startsWith('req-')) throw new UriError(`This payment request needs "${key.slice(4)}", which this wallet does not support.`)
    }
  }
  return req
}
