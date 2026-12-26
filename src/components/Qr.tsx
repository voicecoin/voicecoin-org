import { useEffect, useRef, useState } from 'react'
import { Camera, ImageUp, QrCode as QrIcon, X } from 'lucide-react'
import { encode } from 'uqr'
import jsQR from 'jsqr'
import { parseAmount } from '../core/amount'
import type { Network } from '../core/networks'
import { encodeUri, parseUri, type PaymentRequest } from '../lib/uri'
import { Alert, CopyButton, Mono } from './ui'

/** One SVG path for the dark modules; the 4-module quiet zone is part of the matrix. */
export function qrPath(text: string): { size: number; d: string } {
  const qr = encode(text, { ecc: 'M', border: 4 })
  let d = ''
  qr.data.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x} ${y}h1v1h-1z` }))
  return { size: qr.data.length, d }
}

export function QrCode({ text, px = 200, label }: { text: string; px?: number; label: string }) {
  const { size, d } = qrPath(text)
  return (
    <svg className="qr" data-testid="qr" data-qr-text={text} role="img" aria-label={label} width={px} height={px} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  )
}

/** Receive: the address, its QR code (voicecoin: URI, amount optional) and copy buttons. */
export function ReceiveQr({ address }: { address: string }) {
  const [amt, setAmt] = useState('')
  let amount: bigint | undefined
  let amtErr = ''
  if (amt) {
    try { amount = parseAmount(amt); if (amount <= 0n) { amount = undefined; amtErr = 'Enter an amount above zero.' } } catch (e) { amtErr = (e as Error).message }
  }
  const uri = encodeUri({ address, amount })
  return (
    <div className="receive-qr" data-testid="receive-qr">
      <QrCode text={uri} label={`QR code for ${address}`} />
      <div className="stack" style={{ minWidth: 0, flex: 1 }}>
        <div className="small muted">Your address</div>
        <span data-testid="receive-address"><Mono value={address} /></span>
        <input className="input" value={amt} onChange={(e) => setAmt(e.target.value.trim())} placeholder="Amount to request (optional)" inputMode="decimal" data-testid="receive-amount" />
        {amtErr && <div className="field-error">{amtErr}</div>}
        <div className="row small"><span className="mono faint" style={{ overflowWrap: 'anywhere' }} data-testid="receive-uri">{uri}</span><CopyButton text={uri} /></div>
        <p className="faint small">Scan with a Voicecoin wallet. The amount is only a request; the payer can change it.</p>
      </div>
    </div>
  )
}

type Detector = { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }

function nativeDetector(): Detector | null {
  const BD = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector
  try { return BD ? new BD({ formats: ['qr_code'] }) : null } catch { return null }
}

/** Decodes a QR code from a drawable source: BarcodeDetector when the browser has it, jsQR otherwise. */
async function decodeFrom(src: CanvasImageSource, w: number, h: number, canvas: HTMLCanvasElement, det: Detector | null): Promise<string | null> {
  if (det) {
    try { const r = await det.detect(src); if (r.length) return r[0].rawValue } catch { /* fall back */ }
  }
  if (!w || !h) return null
  // Small pictures (a screenshot of a QR code) decode better scaled up without smoothing.
  for (const k of w < 600 ? [1, 2, 3] : [1]) {
    const cw = w * k, ch = h * k
    canvas.width = cw; canvas.height = ch
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.imageSmoothingEnabled = false
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch)
    ctx.drawImage(src, 0, 0, cw, ch)
    const r = jsQR(ctx.getImageData(0, 0, cw, ch).data, cw, ch, { inversionAttempts: 'attemptBoth' })
    if (r?.data) return r.data
  }
  return null
}

/** Send: scan a voicecoin: QR with the camera or from a picture, then hand the parsed request back. */
export function ScanQr({ net, onResult }: { net: Network; onResult(r: PaymentRequest): void }) {
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState('')
  const [camera, setCamera] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)

  const accept = (text: string): boolean => {
    try { onResult(parseUri(text, net)); setOpen(false); setErr(''); return true } catch (e) { setErr((e as Error).message); return false }
  }

  useEffect(() => {
    if (!open || !camera) return
    let stream: MediaStream | null = null
    let stop = false
    const det = nativeDetector()
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      } catch (e) { setErr(`No camera: ${(e as Error).message}. Choose a picture of the QR code instead.`); setCamera(false); return }
      const v = video.current
      if (!v || stop) return
      v.srcObject = stream
      await v.play().catch(() => {})
      const tick = async () => {
        if (stop) return
        if (v.readyState >= 2 && canvas.current) {
          const text = await decodeFrom(v, v.videoWidth, v.videoHeight, canvas.current, det)
          if (text && accept(text)) return
        }
        setTimeout(tick, 250)
      }
      tick()
    })()
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, camera, net])

  const onFile = async (f: File | undefined) => {
    setErr('')
    if (!f || !canvas.current) return
    if (f.size > 10_000_000) { setErr('That picture is too large (over 10 MB).'); return }
    try {
      const bmp = await createImageBitmap(f)
      const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
      const text = await decodeFrom(bmp, Math.round(bmp.width * scale), Math.round(bmp.height * scale), canvas.current, nativeDetector())
      if (!text) setErr('No QR code found in that picture.')
      else accept(text)
    } catch (e) { setErr(`Could not read that picture: ${(e as Error).message}`) }
  }

  const hasCamera = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
  return (
    <>
      {!open ? (
        <button type="button" className="btn sm" data-testid="scan-open" onClick={() => { setOpen(true); setErr('') }}><QrIcon size={14} /> Scan QR</button>
      ) : (
        <div className="scan" data-testid="scan">
          <div className="row">
            {hasCamera && !camera && <button type="button" className="btn sm" data-testid="scan-camera" onClick={() => setCamera(true)}><Camera size={14} /> Use camera</button>}
            <label className="btn sm"><ImageUp size={14} /> Choose picture<input type="file" accept="image/*" hidden data-testid="scan-file" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = '' }} /></label>
            <button type="button" className="btn ghost sm" onClick={() => { setOpen(false); setCamera(false); setErr('') }}><X size={14} /> Close</button>
          </div>
          {camera && <video ref={video} className="scan-video" muted playsInline data-testid="scan-video" />}
          <canvas ref={canvas} hidden />
        </div>
      )}
      {err && <Alert kind="warn"><span data-testid="scan-error">{err}</span></Alert>}
    </>
  )
}
