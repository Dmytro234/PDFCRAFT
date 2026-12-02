import { useEffect, useRef, useState, useCallback } from "react";

interface ThemeToggleMorphProps {
  size?: number;
  initialTheme?: "light" | "dark";
  onChange?: (theme: "light" | "dark") => void;
  className?: string;
}

export function ThemeToggleMorph({
  size = 48,
  initialTheme = "light",
  onChange,
  className,
}: ThemeToggleMorphProps) {
  const DPI = 2;
  const W = size * DPI;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const s = useRef({ p: 0, dir: 1, running: false, raf: 0, mode: "sun" as "sun" | "moon" });
  const [mode, setMode] = useState<"sun" | "moon">(initialTheme === "dark" ? "moon" : "sun");

  /* ── helpers ───────────────────────────────────────────────── */
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const ease = (t: number) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  function lerpHex(c1: string, c2: string, t: number) {
    const h = (s: string) => parseInt(s, 16);
    const [r1, g1, b1] = [c1.slice(1,3), c1.slice(3,5), c1.slice(5,7)].map(h);
    const [r2, g2, b2] = [c2.slice(1,3), c2.slice(3,5), c2.slice(5,7)].map(h);
    return `rgb(${Math.round(lerp(r1,r2,t))},${Math.round(lerp(g1,g2,t))},${Math.round(lerp(b1,b2,t))})`;
  }

  /* ── draw ──────────────────────────────────────────────────── */
  const draw = useCallback((ctx: CanvasRenderingContext2D, p: number) => {
    const e = ease(Math.max(0, Math.min(1, p)));
    const R = W / 2;
    ctx.clearRect(0, 0, W, W);

    /* background */
    const bg = ctx.createRadialGradient(R, R * 0.7, 0, R, R, R);
    bg.addColorStop(0, lerpHex("#EFF3FB", "#141828", e));
    bg.addColorStop(1, lerpHex("#D6E4F7", "#0d1020", e));
    ctx.beginPath(); ctx.arc(R, R, R, 0, Math.PI * 2);
    ctx.fillStyle = bg; ctx.fill();

    /* clouds — visible only in light phase */
    const cloudA = Math.max(0, 1 - e * 3.5);
    if (cloudA > 0) {
      [[0.22,0.3,0.18,0.07],[0.72,0.22,0.14,0.055],[0.55,0.72,0.16,0.06]]
        .forEach(([fx, fy, rx, ry]) => {
          ctx.save(); ctx.globalAlpha = cloudA * 0.55;
          ctx.beginPath();
          ctx.ellipse(W*fx, W*fy, W*rx, W*ry, 0, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(255,255,255,.9)"; ctx.fill(); ctx.restore();
        });
    }

    /* stars — visible only in dark phase */
    const starA = e < 0.25 ? 0 : e < 0.55 ? (e - 0.25) / 0.3 : 1;
    if (starA > 0) {
      [[0.15,0.15,1.1],[0.78,0.12,0.9],[0.38,0.08,1.3],[0.88,0.28,0.8],
       [0.22,0.65,0.9],[0.82,0.7,1.1],[0.1,0.45,0.8],[0.7,0.5,1.0],
       [0.42,0.88,1.2],[0.9,0.9,0.7],[0.6,0.2,0.7],[0.05,0.82,0.9],
       [0.5,0.5,0.6],[0.3,0.4,0.8],[0.85,0.55,0.7]]
        .forEach(([fx, fy, r]) => {
          ctx.beginPath(); ctx.arc(W*fx, W*fy, r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255,255,255,${starA * 0.7})`; ctx.fill();
        });
    }

    /* sun alpha window: full 0→0.42, fade out 0.42→0.72 */
    const sunA = e < 0.42 ? 1 : e < 0.72 ? 1 - (e - 0.42) / 0.3 : 0;
    /* moon alpha window: fade in 0.28→0.58, full 0.58→1 */
    const moonA = e < 0.28 ? 0 : e < 0.58 ? (e - 0.28) / 0.3 : 1;

    /* ── sun ── */
    if (sunA > 0) {
      const shrink = e > 0.42 ? (e - 0.42) / 0.3 : 0;
      const sc   = 1 - shrink * 0.35;
      const bR   = R * 0.38 * sc;
      const rayB = R * 0.50 * sc;
      const rayL = R * 0.18 * sc;
      const spin = shrink * Math.PI * 0.4;

      /* glow */
      ctx.save(); ctx.globalAlpha = sunA * 0.18;
      ctx.beginPath(); ctx.arc(R, R, R * 0.62 * sc, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(253,230,138,.6)"; ctx.fill(); ctx.restore();

      /* rays */
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + spin;
        ctx.save(); ctx.globalAlpha = sunA * (1 - shrink * 0.6);
        ctx.strokeStyle = "#F59E0B";
        ctx.lineWidth = Math.max(1.5, W * 0.022 * sc);
        ctx.lineCap = "round"; ctx.beginPath();
        ctx.moveTo(R + Math.cos(a) * rayB, R + Math.sin(a) * rayB);
        ctx.lineTo(R + Math.cos(a) * (rayB + rayL), R + Math.sin(a) * (rayB + rayL));
        ctx.stroke(); ctx.restore();
      }

      /* body */
      const sg = ctx.createRadialGradient(R - bR*0.25, R - bR*0.25, 1, R, R, bR);
      sg.addColorStop(0, "#FDE68A"); sg.addColorStop(0.5, "#FBBF24"); sg.addColorStop(1, "#F59E0B");
      ctx.save(); ctx.globalAlpha = sunA;
      ctx.beginPath(); ctx.arc(R, R, bR, 0, Math.PI * 2);
      ctx.fillStyle = sg; ctx.fill(); ctx.restore();
    }

    /* ── moon ── */
    if (moonA > 0) {
      const grow = e < 0.28 ? 0 : e < 0.58 ? (e - 0.28) / 0.3 : 1;
      const sc = 0.7 + grow * 0.3;
      const bR = R * 0.38 * sc;
      const sx = bR * 0.28, sy = -bR * 0.22;

      /* glow */
      ctx.save(); ctx.globalAlpha = moonA * 0.2;
      ctx.beginPath(); ctx.arc(R, R, bR + W * 0.08, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(129,140,248,.35)"; ctx.fill(); ctx.restore();

      /* body */
      const mg = ctx.createRadialGradient(R - bR*0.2, R - bR*0.2, 1, R, R, bR);
      mg.addColorStop(0, "#C7D2FE"); mg.addColorStop(0.45, "#818CF8"); mg.addColorStop(1, "#6366F1");
      ctx.save(); ctx.globalAlpha = moonA;
      ctx.beginPath(); ctx.arc(R, R, bR, 0, Math.PI * 2);
      ctx.fillStyle = mg; ctx.fill();

      /* crescent shadow — uses current bg colour so works on any background */
      ctx.save(); ctx.clip();
      ctx.beginPath(); ctx.arc(R + sx, R + sy, bR * 0.82, 0, Math.PI * 2);
      ctx.fillStyle = lerpHex("#EFF3FB", "#141828", e); ctx.fill();
      ctx.restore(); ctx.restore();

      /* craters */
      [[R-bR*0.38, R+bR*0.2, bR*0.11, moonA*0.35],
       [R-bR*0.15, R+bR*0.45, bR*0.075, moonA*0.28],
       [R-bR*0.55, R-bR*0.1, bR*0.06, moonA*0.22]]
        .forEach(([cx, cy, cr, ca]) => {
          ctx.save(); ctx.globalAlpha = ca;
          ctx.beginPath(); ctx.arc(cx, cy, cr, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(79,91,213,.5)"; ctx.fill(); ctx.restore();
        });
    }
  }, [W]);

  /* ── init ──────────────────────────────────────────────────── */
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    const initP = initialTheme === "dark" ? 1 : 0;
    s.current.p    = initP;
    s.current.mode = initialTheme === "dark" ? "moon" : "sun";
    draw(ctx, initP);
  }, [draw, initialTheme]);

  /* ── click ─────────────────────────────────────────────────── */
  function handleClick() {
    const st = s.current;
    const canvas = canvasRef.current; if (!canvas) return;
    const ctx = canvas.getContext("2d")!;

    if (st.running) { st.dir *= -1; return; }
    st.dir     = st.mode === "sun" ? 1 : -1;
    st.running = true;
    cancelAnimationFrame(st.raf);

    const step = () => {
      st.p += st.dir * 0.012;
      if (st.p >= 1) {
        st.p = 1; st.running = false; st.mode = "moon";
        setMode("moon"); onChange?.("dark");
      } else if (st.p <= 0) {
        st.p = 0; st.running = false; st.mode = "sun";
        setMode("sun"); onChange?.("light");
      }
      draw(ctx, st.p);
      if (st.running) st.raf = requestAnimationFrame(step);
    };
    st.raf = requestAnimationFrame(step);
  }

  return (
    <button
      onClick={handleClick}
      aria-label={mode === "sun" ? "Увімкнути темну тему" : "Увімкнути світлу тему"}
      aria-pressed={mode === "moon"}
      className={className}
      style={{
        width: size, height: size,
        border: "none", background: "none",
        cursor: "pointer", padding: 0, outline: "none",
        borderRadius: "50%", flexShrink: 0,
        WebkitTapHighlightColor: "transparent",
      }}
    >
      <canvas
        ref={canvasRef}
        width={W}
        height={W}
        style={{ width: size, height: size, borderRadius: "50%", display: "block" }}
      />
    </button>
  );
}

export default ThemeToggleMorph;
