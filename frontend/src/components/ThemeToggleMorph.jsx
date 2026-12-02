import { useRef, useState, useEffect, useCallback } from 'react'

/* ── Color constants ──────────────────────────────────────────────────────── */
const LIGHT_BG  = '#EFF3FB'
const LIGHT_BG2 = '#D6E4F7'
const DARK_BG   = '#141828'
const DARK_BG2  = '#0d1020'

/* ── Fixed star positions [fx, fy, fr] — relative (0..1), origin = center ── */
const STARS = [
  [0.14, 0.09, 0.024], [0.83, 0.06, 0.017], [0.45, 0.03, 0.021],
  [0.91, 0.19, 0.015], [0.03, 0.31, 0.019], [0.70, 0.14, 0.027],
  [0.96, 0.47, 0.015], [0.21, 0.17, 0.013], [0.74, 0.31, 0.021],
  [0.11, 0.62, 0.017], [0.89, 0.71, 0.019], [0.52, 0.83, 0.014],
  [0.07, 0.86, 0.022], [0.69, 0.91, 0.016], [0.31, 0.95, 0.018],
]

/* ── Helpers ──────────────────────────────────────────────────────────────── */
function hexToRgb(hex) {
  const h = hex.replace('#', '')
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}

function lerpHex(a, b, t) {
  const [ar, ag, ab] = hexToRgb(a)
  const [br, bg, bb] = hexToRgb(b)
  return `rgb(${Math.round(ar + (br - ar) * t)},${Math.round(ag + (bg - ag) * t)},${Math.round(ab + (bb - ab) * t)})`
}

function ease(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

/* ── drawFrame(ctx, W, p, time) ───────────────────────────────────────────── */
function drawFrame(ctx, W, p, time) {
  const H  = W
  const cx = W / 2, cy = H / 2
  const bR = W * 0.28
  const ep = ease(Math.max(0, Math.min(1, p)))

  /* Background — transparent so button CSS background shows through */
  ctx.clearRect(0, 0, W, H)

  /* Note: the spiral spin+pulse itself is done as a compositor-driven CSS/WAAPI
     transform on the <canvas> element (see handleClick below), not here. Doing
     it with ctx.rotate() on the main thread made it visibly stutter whenever
     the app-wide theme restyle (triggered mid-transition) blocked the JS
     thread for a frame or two — a rotated scene makes any dropped frame read
     as a jump, while the compositor animation keeps ticking regardless. */

  /* Clouds — 3 ellipses, visible at p < ~0.3 */
  const cloudA = Math.max(0, 1 - p * 3.5) * 0.55
  if (cloudA > 0.005) {
    ctx.save()
    ctx.globalAlpha = cloudA
    ctx.fillStyle = 'rgba(255,255,255,0.9)'
    const ccx = cx, ccy = cy + bR * 0.42
    ctx.beginPath(); ctx.ellipse(ccx,             ccy,             bR * 0.55, bR * 0.27, 0, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.ellipse(ccx - bR * 0.46, ccy + bR * 0.09, bR * 0.39, bR * 0.21, 0, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.ellipse(ccx + bR * 0.46, ccy + bR * 0.09, bR * 0.39, bR * 0.21, 0, 0, Math.PI * 2); ctx.fill()
    ctx.restore()
  }

  /* Stars — slow group orbit + individual twinkle, visible at p > ~0.25 */
  const starA = Math.max(0, (p - 0.25) / 0.75) * 0.7
  if (starA > 0.005) {
    ctx.save()
    ctx.fillStyle = '#ffffff'
    // All stars slowly orbit the canvas center together
    const orbitAngle = time * 0.003
    const cosO = Math.cos(orbitAngle), sinO = Math.sin(orbitAngle)
    for (let i = 0; i < STARS.length; i++) {
      const [fx, fy, fr] = STARS[i]
      // Rotate position around (0.5, 0.5)
      const dx = fx - 0.5, dy = fy - 0.5
      const rx = cosO * dx - sinO * dy + 0.5
      const ry = sinO * dx + cosO * dy + 0.5
      // Each star twinkles at its own phase
      const twinkle = 0.8 + 0.2 * Math.sin(time * 0.04 + i * 1.9)
      ctx.globalAlpha = starA * twinkle
      ctx.beginPath()
      ctx.arc(rx * W, ry * H, fr * W, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  /* Sun — visible at p < 0.72 */
  const sunA = p < 0.42 ? 1 : Math.max(0, 1 - (p - 0.42) / (0.72 - 0.42))
  if (sunA > 0.005) {
    ctx.save()
    ctx.globalAlpha = sunA

    // Yellow glow halo
    const gR    = bR * 1.65
    const gGrad = ctx.createRadialGradient(cx, cy, bR * 0.8, cx, cy, gR)
    gGrad.addColorStop(0, 'rgba(253,230,138,0.38)')
    gGrad.addColorStop(1, 'rgba(253,230,138,0)')
    ctx.fillStyle = gGrad
    ctx.beginPath(); ctx.arc(cx, cy, gR, 0, Math.PI * 2); ctx.fill()

    // 8 rays — dot chains that fade amber → pale yellow → white-transparent
    const rAngle  = time * 0.008          // ~27°/sec at 60fps, full lap ≈ 13s
    const DOTS    = 7
    const rStart  = bR * 1.18
    const rEnd    = bR * (1.72 - p * 0.30)
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + rAngle
      for (let d = 0; d < DOTS; d++) {
        const t    = d / (DOTS - 1)                       // 0 = inner, 1 = outer
        const r    = rStart + (rEnd - rStart) * t
        const dotR = W * (0.040 - t * 0.030)              // large → tiny
        const alpha = sunA * (1 - t * 0.93)               // full → near-zero
        // Color: amber #F59E0B → warm yellow #FDE68A → white
        const rc = Math.round(245 + t * 10)
        const gc = Math.round(158 + t * 94)
        const bc = Math.round(11  + t * 244)
        ctx.save()
        ctx.globalAlpha = alpha
        ctx.fillStyle   = `rgb(${rc},${gc},${bc})`
        ctx.beginPath()
        ctx.arc(
          cx + Math.cos(a) * r,
          cy + Math.sin(a) * r,
          Math.max(0.5, dotR),
          0, Math.PI * 2
        )
        ctx.fill()
        ctx.restore()
      }
    }

    // Sun body
    const sGrad = ctx.createRadialGradient(cx - bR * 0.2, cy - bR * 0.2, 0, cx, cy, bR)
    sGrad.addColorStop(0,   '#FDE68A')
    sGrad.addColorStop(0.5, '#FBBF24')
    sGrad.addColorStop(1,   '#F59E0B')
    ctx.fillStyle = sGrad
    ctx.beginPath(); ctx.arc(cx, cy, bR, 0, Math.PI * 2); ctx.fill()

    ctx.restore()
  }

  /* Moon — visible at p > 0.28 */
  const moonA = p < 0.28 ? 0 : Math.min(1, (p - 0.28) / (0.58 - 0.28))
  if (moonA > 0.005) {
    ctx.save()
    ctx.globalAlpha = moonA

    // Blue glow halo
    const mgR    = bR * 1.55
    const mgGrad = ctx.createRadialGradient(cx, cy, bR * 0.7, cx, cy, mgR)
    mgGrad.addColorStop(0, 'rgba(99,102,241,0.32)')
    mgGrad.addColorStop(1, 'rgba(99,102,241,0)')
    ctx.fillStyle = mgGrad
    ctx.beginPath(); ctx.arc(cx, cy, mgR, 0, Math.PI * 2); ctx.fill()

    // Clip to moon body
    ctx.save()
    ctx.beginPath(); ctx.arc(cx, cy, bR, 0, Math.PI * 2); ctx.clip()

    // Moon body gradient
    const mGrad = ctx.createRadialGradient(cx - bR * 0.2, cy - bR * 0.2, 0, cx, cy, bR)
    mGrad.addColorStop(0,   '#C7D2FE')
    mGrad.addColorStop(0.5, '#818CF8')
    mGrad.addColorStop(1,   '#6366F1')
    ctx.fillStyle = mGrad
    ctx.fillRect(cx - bR, cy - bR, bR * 2, bR * 2)

    // Craters before crescent shadow so shadow cleanly covers the dark side
    ctx.fillStyle = 'rgba(79,91,213,0.5)'
    ctx.beginPath(); ctx.arc(cx - bR * 0.45, cy + bR * 0.30, bR * 0.090, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.arc(cx - bR * 0.62, cy + bR * 0.08, bR * 0.065, 0, Math.PI * 2); ctx.fill()
    ctx.beginPath(); ctx.arc(cx - bR * 0.28, cy + bR * 0.52, bR * 0.050, 0, Math.PI * 2); ctx.fill()

    // Crescent: use a dark background color close to the panel
    ctx.fillStyle = ep > 0.5 ? '#090d1c' : '#f0f5ff'
    ctx.beginPath()
    ctx.arc(cx + bR * 0.28, cy - bR * 0.22, bR * 0.88, 0, Math.PI * 2)
    ctx.fill()

    ctx.restore() // end moon clip

    ctx.restore() // end globalAlpha
  }

  /* Spiral vortex particles — only visible mid-transition, tracing an
     Archimedean spiral that swirls inward/outward as the theme morphs. */
  const swirlEnvelope = Math.sin(ep * Math.PI) // 0 → 1 → 0 across the transition
  if (swirlEnvelope > 0.01) {
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    const dayColor   = hexToRgb('#FBBF24')
    const nightColor = hexToRgb('#818CF8')
    const N = 22
    for (let i = 0; i < N; i++) {
      const t   = i / N
      const ang = t * Math.PI * 6 + time * 0.05 + ep * Math.PI * 5
      const rad = bR * (0.20 + t * 1.5) * (0.35 + 0.65 * swirlEnvelope)
      const x   = cx + Math.cos(ang) * rad
      const y   = cy + Math.sin(ang) * rad
      const dotR = W * 0.016 * (1 - t) * swirlEnvelope
      const mix  = t
      const rC = Math.round(dayColor[0] + (nightColor[0] - dayColor[0]) * mix)
      const gC = Math.round(dayColor[1] + (nightColor[1] - dayColor[1]) * mix)
      const bC = Math.round(dayColor[2] + (nightColor[2] - dayColor[2]) * mix)
      ctx.globalAlpha = swirlEnvelope * (1 - t) * 0.85
      ctx.fillStyle   = `rgb(${rC},${gC},${bC})`
      ctx.beginPath()
      ctx.arc(x, y, Math.max(0.4, dotR), 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
}

/* ── ThemeToggleMorph ─────────────────────────────────────────────────────── */
export default function ThemeToggleMorph({
  size = 48,
  initialTheme = 'light',
  onChange,
  className,
}) {
  const canvasRef   = useRef(null)
  const progressRef = useRef(initialTheme === 'dark' ? 1 : 0)
  const dirRef      = useRef(0)
  const timeRef     = useRef(0)
  const onChangeRef = useRef(onChange)
  const [mode, setMode] = useState(initialTheme === 'dark' ? 'moon' : 'sun')

  useEffect(() => { onChangeRef.current = onChange }, [onChange])

  // Always-on RAF loop — drives both idle animations and transition.
  // Uses real elapsed time (not raf-tick count) so the spiral morph takes the
  // same ~650ms regardless of display refresh rate.
  useEffect(() => {
    let raf
    let lastTs = null

    function loop(ts) {
      if (lastTs == null) lastTs = ts
      const dt = Math.min(48, ts - lastTs) // clamp to avoid a huge jump after a tab was backgrounded
      lastTs = ts
      const frames = dt / (1000 / 60) // normalize to "frames at 60fps" for the idle-animation tuning below

      timeRef.current += frames
      const canvas = canvasRef.current
      if (!canvas) { raf = requestAnimationFrame(loop); return }

      const ctx = canvas.getContext('2d')
      const W   = size * 2
      ctx.clearRect(0, 0, W, W)

      // Advance transition progress — full sun↔moon morph takes ~650ms
      if (dirRef.current !== 0) {
        const prevP = progressRef.current
        const d     = dirRef.current
        progressRef.current = Math.max(0, Math.min(1, prevP + d * (dt / 650)))
        const p = progressRef.current

        // Theme switches at visual midpoint, not at animation end
        if ((d > 0 && prevP < 0.5 && p >= 0.5) || (d < 0 && prevP > 0.5 && p <= 0.5)) {
          const m = p >= 0.5 ? 'moon' : 'sun'
          setMode(m)
          onChangeRef.current?.(m === 'moon' ? 'dark' : 'light')
        }

        if ((d > 0 && p >= 1) || (d < 0 && p <= 0)) dirRef.current = 0
      }

      drawFrame(ctx, W, progressRef.current, timeRef.current)
      raf = requestAnimationFrame(loop)
    }

    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [size])

  const handleClick = useCallback(() => {
    // Reverse if already animating, otherwise start in the right direction
    dirRef.current = dirRef.current !== 0
      ? -dirRef.current
      : (progressRef.current < 0.5 ? 1 : -1)

    // Spiral spin+pulse runs on the compositor (Web Animations API on the
    // canvas' own transform), not inside the JS canvas-drawing loop — that
    // keeps it buttery smooth even when the app-wide theme restyle that
    // fires mid-transition blocks the main thread for a frame or two.
    canvasRef.current?.animate(
      [
        { transform: 'rotate(0deg) scale(1)' },
        { transform: 'rotate(360deg) scale(0.84)', offset: 0.5 },
        { transform: 'rotate(720deg) scale(1)' },
      ],
      { duration: 650, easing: 'cubic-bezier(0.45,0,0.55,1)' }
    )
  }, [])

  const label = mode === 'moon' ? 'Увімкнути світлу тему' : 'Увімкнути темну тему'

  return (
    <button
      onClick={handleClick}
      aria-label={label}
      aria-pressed={mode === 'moon'}
      className={className}
      style={{
        width: size, height: size,
        border: 'none', background: 'none',
        cursor: 'pointer', padding: 0, outline: 'none',
        borderRadius: '50%',
      }}
    >
      <canvas
        ref={canvasRef}
        width={size * 2}
        height={size * 2}
        style={{ width: size, height: size, borderRadius: '50%', display: 'block' }}
      />
    </button>
  )
}
