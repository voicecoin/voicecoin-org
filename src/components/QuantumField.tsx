import { useEffect, useRef } from 'react'

// Background for the home hero: sparse stars (as on qtmcoin.org) and a few
// slowly drifting wave-function curves. Thin lines, low opacity; static frame
// when the user prefers reduced motion.
export function QuantumField() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let w = 0, h = 0, raf = 0
    let stars: { x: number; y: number; r: number; p: number }[] = []

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = canvas.clientWidth; h = canvas.clientHeight
      canvas.width = w * dpr; canvas.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const n = Math.round((w * h) / 9000)
      stars = Array.from({ length: n }, () => ({ x: Math.random() * w, y: Math.random() * h, r: Math.random() * 1.1 + 0.3, p: Math.random() * Math.PI * 2 }))
    }

    // Each curve: a Gaussian-enveloped carrier wave (a wave packet) plus a
    // second harmonic, so neighbouring curves interfere as they drift.
    const curves = [
      { y: 0.38, a: 0.10, k: 2.2, s: 0.18, hue: 195, o: 0.55 },
      { y: 0.50, a: 0.14, k: 1.6, s: -0.13, hue: 235, o: 0.50 },
      { y: 0.62, a: 0.09, k: 2.8, s: 0.22, hue: 265, o: 0.45 },
      { y: 0.46, a: 0.06, k: 4.1, s: -0.27, hue: 210, o: 0.30 },
      { y: 0.56, a: 0.07, k: 3.4, s: 0.31, hue: 250, o: 0.30 },
    ]

    const draw = (t: number) => {
      const time = t / 1000
      ctx.clearRect(0, 0, w, h)
      for (const s of stars) {
        const tw = still ? 0.6 : 0.45 + 0.35 * Math.sin(time * 0.8 + s.p)
        ctx.fillStyle = `rgba(120, 190, 255, ${tw * 0.55})`
        ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill()
      }
      ctx.lineWidth = 1.2
      for (const c of curves) {
        const grad = ctx.createLinearGradient(0, 0, w, 0)
        grad.addColorStop(0, `hsla(${c.hue}, 90%, 62%, 0)`)
        grad.addColorStop(0.5, `hsla(${c.hue}, 90%, 62%, ${c.o})`)
        grad.addColorStop(1, `hsla(${c.hue + 30}, 90%, 62%, 0)`)
        ctx.strokeStyle = grad
        ctx.beginPath()
        const centre = 0.5 + 0.18 * Math.sin(time * c.s)
        for (let x = 0; x <= w; x += 3) {
          const u = x / w
          const env = Math.exp(-((u - centre) ** 2) / 0.09)
          const ph = u * Math.PI * 2 * c.k - time * c.s * 4
          const y = h * c.y + h * c.a * env * (Math.sin(ph) + 0.35 * Math.sin(2.3 * ph + time * 0.5))
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
        }
        ctx.stroke()
      }
      if (!still) raf = requestAnimationFrame(draw)
    }

    resize()
    window.addEventListener('resize', resize)
    raf = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', resize) }
  }, [])

  return <canvas ref={ref} className="vc-qfield" aria-hidden="true" />
}
