import { useCallback } from 'react'
import { TOOLS } from '../config/toolsConfig'
import { DESKTOP_LIMITS } from '../config/limits'

// ─── 3D Tool Icon SVGs ────────────────────────────────────────────────────────
function ToolIcon({ toolId }) {
  const p = toolId

  // Shared document shape: isometric 3D — skewed side/bottom faces give real
  // depth (not just flat shading), plus a soft ambient shadow and specular gloss.
  const Doc = ({ x, y, w, h, fold = 7, gid, sid }) => {
    const r = 3
    const d = Math.min(3.5, w * 0.09, h * 0.09)  // extrusion depth, scaled to size
    return (
      <>
        {/* Ambient shadow on "ground" */}
        <ellipse cx={x + w / 2} cy={y + h + d + 2} rx={w / 2 + 1.5} ry={2.4} fill="rgba(0,0,0,0.32)"/>
        {/* Right side face — skewed parallelogram (isometric depth) */}
        <polygon
          points={`${x+w},${y+fold} ${x+w+d},${y+fold+d} ${x+w+d},${y+h+d} ${x+w},${y+h}`}
          fill={`url(#${sid})`} opacity="0.92"
        />
        {/* Bottom face — skewed parallelogram */}
        <polygon
          points={`${x},${y+h} ${x+d},${y+h+d} ${x+w+d},${y+h+d} ${x+w},${y+h}`}
          fill={`url(#${sid})`} opacity="0.82"
        />
        {/* Main face */}
        <rect x={x} y={y} width={w} height={h} rx={r} fill={`url(#${gid})`}/>
        {/* Fold shadow */}
        <path d={`M${x+w-fold},${y} L${x+w},${y} L${x+w},${y+fold} Z`} fill="rgba(0,0,0,0.25)"/>
        {/* Fold highlight */}
        <path d={`M${x+w-fold},${y} L${x+w},${y+fold} L${x+w-fold},${y+fold} Z`} fill="rgba(255,255,255,0.30)"/>
        {/* Top gloss */}
        <rect x={x} y={y} width={w} height={h*0.38} rx={r} fill="rgba(255,255,255,0.16)"/>
        {/* Specular highlight streak */}
        <rect x={x+w*0.1} y={y+h*0.05} width={w*0.16} height={h*0.46} rx={w*0.08} fill="rgba(255,255,255,0.20)"/>
        {/* Left edge highlight */}
        <rect x={x} y={y} width={1.5} height={h} rx="1" fill="rgba(255,255,255,0.22)"/>
      </>
    )
  }

  // Text lines on a document
  const Lines = ({ x, y, w, gap = 5, count = 3, opacity = 0.65 }) =>
    Array.from({ length: count }, (_, i) => (
      <rect key={i} x={x} y={y + i * gap} width={i === count-1 ? w * 0.7 : w}
        height={2} rx="1" fill={`rgba(255,255,255,${opacity - i*0.12})`}/>
    ))

  switch (toolId) {

    /* ── MERGE ─ teal/emerald ── */
    case 'merge': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#6EE7B7"/>
            <stop offset="50%"  stopColor="#34D399"/>
            <stop offset="100%" stopColor="#059669"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#065f46"/><stop offset="100%" stopColor="#022c22"/>
          </linearGradient>
        </defs>
        {/* Back-left doc */}
        <Doc x={3} y={10} w={22} h={28} fold={6} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={6} y={18} w={15} count={3} gap={5}/>
        {/* Back-right doc */}
        <Doc x={39} y={10} w={22} h={28} fold={6} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={42} y={18} w={15} count={3} gap={5}/>
        {/* Merge arrow circle */}
        <circle cx="32" cy="28" r="9" fill="rgba(0,0,0,0.25)"/>
        <circle cx="32" cy="27" r="9" fill="url(#merge-g)" opacity="0.95"/>
        <circle cx="32" cy="27" r="9" fill="rgba(255,255,255,0.12)"/>
        {/* Plus sign */}
        <rect x="29" y="26" width="6" height="2.5" rx="1.2" fill="white" opacity="0.95"/>
        <rect x="30.75" y="24.2" width="2.5" height="6" rx="1.2" fill="white" opacity="0.95"/>
      </svg>
    )

    /* ── SPLIT ─ rose/red ── */
    case 'split': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#FCA5A5"/>
            <stop offset="50%"  stopColor="#F87171"/>
            <stop offset="100%" stopColor="#DC2626"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#991b1b"/><stop offset="100%" stopColor="#450a0a"/>
          </linearGradient>
        </defs>
        {/* Top document */}
        <Doc x={14} y={3} w={36} h={26} fold={8} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={18} y={10} w={24} count={3} gap={5}/>
        {/* Dashed cut line */}
        <line x1="32" y1="31" x2="32" y2="42" stroke="white" strokeWidth="2"
          strokeDasharray="3 2.5" strokeLinecap="round" opacity="0.8"/>
        {/* Arrow left */}
        <path d="M32 42 L20 50" stroke="white" strokeWidth="2.2" strokeLinecap="round" opacity="0.8"/>
        <path d="M32 42 L44 50" stroke="white" strokeWidth="2.2" strokeLinecap="round" opacity="0.8"/>
        {/* Bottom-left doc */}
        <Doc x={2} y={46} w={24} h={16} fold={5} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={5} y={50} w={16} count={2} gap={5}/>
        {/* Bottom-right doc */}
        <Doc x={38} y={46} w={24} h={16} fold={5} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={41} y={50} w={16} count={2} gap={5}/>
      </svg>
    )

    /* ── PAGES ─ sky blue ── */
    case 'pages': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#BAE6FD"/>
            <stop offset="50%"  stopColor="#38BDF8"/>
            <stop offset="100%" stopColor="#0284C7"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0c4a6e"/><stop offset="100%" stopColor="#082f49"/>
          </linearGradient>
        </defs>
        <Doc x={8} y={4} w={48} h={56} fold={11} gid={`${p}-g`} sid={`${p}-s`}/>
        {/* Row 1 checkbox */}
        <rect x="14" y="17" width="9" height="9" rx="2" fill="rgba(255,255,255,0.22)" stroke="rgba(255,255,255,0.5)" strokeWidth="1.2"/>
        <polyline points="16,21.5 19,24.5 24,18.5" stroke="white" strokeWidth="2"
          fill="none" strokeLinecap="round" strokeLinejoin="round"/>
        <rect x="26" y="19" width="22" height="2.5" rx="1.2" fill="rgba(255,255,255,0.7)"/>
        <rect x="26" y="23" width="16" height="2" rx="1" fill="rgba(255,255,255,0.4)"/>
        {/* Row 2 checkbox */}
        <rect x="14" y="32" width="9" height="9" rx="2" fill="rgba(255,255,255,0.22)" stroke="rgba(255,255,255,0.5)" strokeWidth="1.2"/>
        <polyline points="16,36.5 19,39.5 24,33.5" stroke="white" strokeWidth="2"
          fill="none" strokeLinecap="round" strokeLinejoin="round"/>
        <rect x="26" y="34" width="22" height="2.5" rx="1.2" fill="rgba(255,255,255,0.7)"/>
        <rect x="26" y="38" width="16" height="2" rx="1" fill="rgba(255,255,255,0.4)"/>
        {/* Row 3 checkbox (unchecked) */}
        <rect x="14" y="47" width="9" height="9" rx="2" fill="rgba(255,255,255,0.10)" stroke="rgba(255,255,255,0.35)" strokeWidth="1.2"/>
        <rect x="26" y="49" width="22" height="2.5" rx="1.2" fill="rgba(255,255,255,0.45)"/>
        <rect x="26" y="53" width="14" height="2" rx="1" fill="rgba(255,255,255,0.28)"/>
      </svg>
    )

    /* ── RENAME/ID ─ violet ── */
    case 'renameid': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#DDD6FE"/>
            <stop offset="50%"  stopColor="#A78BFA"/>
            <stop offset="100%" stopColor="#7C3AED"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4c1d95"/><stop offset="100%" stopColor="#2e1065"/>
          </linearGradient>
          <linearGradient id={`${p}-badge`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#C4B5FD"/>
            <stop offset="100%" stopColor="#7C3AED"/>
          </linearGradient>
        </defs>
        <Doc x={4} y={4} w={36} h={46} fold={9} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={9} y={16} w={24} count={3} gap={5}/>
        {/* ID badge */}
        <rect x="28" y="34" width="32" height="22" rx="5" fill="rgba(0,0,0,0.3)"/>
        <rect x="27" y="33" width="32" height="22" rx="5" fill="url(#renameid-badge)"/>
        <rect x="27" y="33" width="32" height="9" rx="5" fill="rgba(255,255,255,0.20)"/>
        <text x="43" y="48" fontSize="12" fontWeight="800" textAnchor="middle"
          fill="white" fontFamily="system-ui, sans-serif" letterSpacing="1">ID</text>
        {/* Pencil edit symbol */}
        <circle cx="14" cy="50" r="7" fill="rgba(0,0,0,0.2)"/>
        <circle cx="14" cy="49" r="7" fill="url(#renameid-g)" opacity="0.9"/>
        <path d="M11 51.5 L13.5 46.5 L17 50 L12 52.5 Z" fill="white" opacity="0.9"/>
        <path d="M13.5 46.5 L17 50 L18 47.5 L15 45 Z" fill="rgba(255,255,255,0.6)"/>
      </svg>
    )

    /* ── AUTO-RENAME ─ green ── */
    case 'autorename': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#BBF7D0"/>
            <stop offset="50%"  stopColor="#4ADE80"/>
            <stop offset="100%" stopColor="#16A34A"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#166534"/><stop offset="100%" stopColor="#052e16"/>
          </linearGradient>
          <linearGradient id={`${p}-badge`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#86EFAC"/>
            <stop offset="100%" stopColor="#16A34A"/>
          </linearGradient>
        </defs>
        <Doc x={4} y={4} w={36} h={46} fold={9} gid={`${p}-g`} sid={`${p}-s`}/>
        {/* Bold black title line (the detection trigger) */}
        <rect x={9} y={15} width={22} height={3.4} rx="1.4" fill="rgba(5,20,10,0.75)"/>
        <Lines x={9} y={23} w={24} count={2} gap={5} opacity={0.5}/>
        {/* Sparkle / auto-detect badge */}
        <circle cx="46" cy="46" r="15" fill="rgba(0,0,0,0.28)"/>
        <circle cx="46" cy="45" r="15" fill="url(#autorename-badge)" opacity="0.95"/>
        <circle cx="46" cy="45" r="15" fill="rgba(255,255,255,0.10)"/>
        <path d="M46 37 L48 43.5 L54.5 45 L48 46.5 L46 53 L44 46.5 L37.5 45 L44 43.5 Z"
          fill="white" opacity="0.95"/>
      </svg>
    )

    /* ── ATTACH FILE ─ sky blue ── */
    case 'attach': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#BAE6FD"/>
            <stop offset="50%"  stopColor="#38BDF8"/>
            <stop offset="100%" stopColor="#0284C7"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0c4a6e"/><stop offset="100%" stopColor="#082f49"/>
          </linearGradient>
          <linearGradient id={`${p}-badge`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#7DD3FC"/>
            <stop offset="100%" stopColor="#0284C7"/>
          </linearGradient>
        </defs>
        {/* Stack of main docs (the N files) */}
        <Doc x={3} y={10} w={34} h={44} fold={9} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={8} y={20} w={22} count={4} gap={6}/>
        {/* Small attached doc, clipped onto the stack */}
        <Doc x={30} y={2} w={20} h={26} fold={6} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={33} y={9} w={13} count={2} gap={5}/>
        {/* Plus badge — "add to each" */}
        <circle cx="48" cy="50" r="11" fill="rgba(0,0,0,0.28)"/>
        <circle cx="48" cy="49" r="11" fill={`url(#${p}-badge)`}/>
        <circle cx="48" cy="49" r="11" fill="rgba(255,255,255,0.14)"/>
        <rect x="43.5" y="47.7" width="9"   height="2.6" rx="1.3" fill="white"/>
        <rect x="46.7" y="44.5" width="2.6" height="9"   rx="1.3" fill="white"/>
      </svg>
    )

    /* ── COMPRESS ─ orange ── */
    case 'compress': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#FED7AA"/>
            <stop offset="50%"  stopColor="#FB923C"/>
            <stop offset="100%" stopColor="#EA580C"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#9a3412"/><stop offset="100%" stopColor="#431407"/>
          </linearGradient>
        </defs>
        <Doc x={8} y={4} w={36} h={44} fold={9} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={13} y={14} w={26} count={3} gap={5}/>
        {/* Compression arrows */}
        <path d="M22 32 L22 40" stroke="white" strokeWidth="2.5" strokeLinecap="round" opacity="0.85"/>
        <path d="M18 37 L22 41 L26 37" stroke="white" strokeWidth="2.2" fill="none"
          strokeLinecap="round" strokeLinejoin="round" opacity="0.85"/>
        <path d="M22 26 L22 18" stroke="white" strokeWidth="2.5" strokeLinecap="round" opacity="0.85"/>
        <path d="M18 21 L22 17 L26 21" stroke="white" strokeWidth="2.2" fill="none"
          strokeLinecap="round" strokeLinejoin="round" opacity="0.85"/>
        {/* ZIP badge */}
        <rect x="34" y="42" width="26" height="18" rx="5" fill="rgba(0,0,0,0.3)"/>
        <rect x="33" y="41" width="26" height="18" rx="5" fill="url(#compress-g)"/>
        <rect x="33" y="41" width="26" height="7" rx="5" fill="rgba(255,255,255,0.22)"/>
        <text x="46" y="54" fontSize="10" fontWeight="800" textAnchor="middle"
          fill="white" fontFamily="system-ui, sans-serif" letterSpacing="0.5">ZIP</text>
      </svg>
    )

    /* ── CONVERTER ─ teal-cyan ── */
    case 'converter': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#99F6E4"/>
            <stop offset="50%"  stopColor="#2DD4BF"/>
            <stop offset="100%" stopColor="#0D9488"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0f4c42"/><stop offset="100%" stopColor="#042f2e"/>
          </linearGradient>
        </defs>
        {/* Left doc (source) */}
        <Doc x={2} y={12} w={24} h={30} fold={6} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={6} y={20} w={16} count={3} gap={5}/>
        {/* Right doc (result) */}
        <Doc x={38} y={20} w={24} h={30} fold={6} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={42} y={28} w={16} count={3} gap={5}/>
        {/* Cycle arrows */}
        <path d="M30 22 C34 18 38 20 38 24" stroke="white" strokeWidth="2.5"
          fill="none" strokeLinecap="round" opacity="0.9"/>
        <path d="M35.5 19.5 L38 24 L33.5 24.5" stroke="white" strokeWidth="2.2"
          fill="none" strokeLinecap="round" strokeLinejoin="round" opacity="0.9"/>
        <path d="M34 42 C30 46 26 44 26 40" stroke="white" strokeWidth="2.5"
          fill="none" strokeLinecap="round" opacity="0.9"/>
        <path d="M28.5 44.5 L26 40 L30.5 39.5" stroke="white" strokeWidth="2.2"
          fill="none" strokeLinecap="round" strokeLinejoin="round" opacity="0.9"/>
      </svg>
    )

    /* ── EML → PDF ─ sky blue ── */
    case 'eml2pdf': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#BAE6FD"/>
            <stop offset="50%"  stopColor="#38BDF8"/>
            <stop offset="100%" stopColor="#0284C7"/>
          </linearGradient>
        </defs>
        <rect x="10" y="16" width="44" height="32" rx="4" fill={`url(#${p}-g)`} opacity="0.95"/>
        <path d="M12 19L32 35L52 19" stroke="white" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
        <path d="M30 50 C26 54 22 52 22 48" stroke="white" strokeWidth="2.5" fill="none" strokeLinecap="round" opacity="0.9"/>
        <path d="M24.5 52.5 L22 48 L26.5 47.5" stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" opacity="0.9"/>
        <Doc x={36} y={42} w={16} h={18} fold={4} gid={`${p}-g`} sid={`${p}-g`}/>
        <Lines x={39} y={48} w={10} count={2} gap={4}/>
      </svg>
    )

    /* ── PAGE NUMBERS ─ amber ── */
    case 'pagenums': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#FDE68A"/>
            <stop offset="50%"  stopColor="#FBBF24"/>
            <stop offset="100%" stopColor="#D97706"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#78350f"/><stop offset="100%" stopColor="#3b1500"/>
          </linearGradient>
        </defs>
        <Doc x={6} y={3} w={52} h={58} fold={12} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={12} y={14} w={36} count={4} gap={6}/>
        {/* Page number bar */}
        <rect x="6.5" y="50" width="51" height="11" rx="3" fill="rgba(0,0,0,0.28)"/>
        <rect x="6" y="49" width="51" height="11" rx="3" fill="url(#pagenums-s)"/>
        <rect x="6" y="49" width="51" height="4" rx="3" fill="rgba(255,255,255,0.18)"/>
        <text x="32" y="57.5" fontSize="9" fontWeight="700" textAnchor="middle"
          fill="rgba(255,255,255,0.9)" fontFamily="system-ui, sans-serif">3 / 12</text>
      </svg>
    )

    /* ── EDITOR ─ pink/rose ── */
    case 'edit': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#FBCFE8"/>
            <stop offset="50%"  stopColor="#F472B6"/>
            <stop offset="100%" stopColor="#DB2777"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#831843"/><stop offset="100%" stopColor="#4a0728"/>
          </linearGradient>
          <linearGradient id={`${p}-pen`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%"   stopColor="#FDBA74"/>
            <stop offset="100%" stopColor="#F97316"/>
          </linearGradient>
        </defs>
        <Doc x={4} y={4} w={38} h={48} fold={9} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={9} y={16} w={26} count={4} gap={6}/>
        {/* Highlighted text selection */}
        <rect x="9" y="34" width="26" height="6" rx="2" fill="rgba(255,255,255,0.28)"/>
        {/* Pencil */}
        <g transform="rotate(-42, 46, 34)">
          <rect x="40" y="18" width="12" height="32" rx="3" fill="rgba(0,0,0,0.2)"/>
          <rect x="39" y="17" width="12" height="32" rx="3" fill="url(#edit-pen)"/>
          <rect x="39" y="17" width="12" height="9"  rx="3" fill="rgba(255,255,255,0.30)"/>
          <rect x="39" y="41" width="12" height="8"  rx="2" fill="rgba(30,30,50,0.45)"/>
          <path d="M39 48 L45 54 L51 48" fill="#FBCFE8"/>
          <circle cx="45" cy="55" r="2.2" fill="#831843"/>
        </g>
      </svg>
    )

    /* ── SEARCH ─ indigo ── */
    case 'search': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#C7D2FE"/>
            <stop offset="50%"  stopColor="#818CF8"/>
            <stop offset="100%" stopColor="#4F46E5"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#312e81"/><stop offset="100%" stopColor="#1e1b4b"/>
          </linearGradient>
        </defs>
        <Doc x={3} y={4} w={34} h={44} fold={8} gid={`${p}-g`} sid={`${p}-s`}/>
        <Lines x={8} y={14} w={22} count={4} gap={6}/>
        {/* Highlighted result line */}
        <rect x="8" y="32" width="22" height="5" rx="1.5" fill="rgba(255,255,255,0.30)"/>
        {/* Magnifying glass */}
        <circle cx="44" cy="42" r="14" fill="rgba(0,0,0,0.25)"/>
        <circle cx="43" cy="41" r="14" fill="url(#search-s)" opacity="0.9"/>
        <circle cx="43" cy="41" r="10" fill="rgba(0,0,20,0.3)" stroke="rgba(255,255,255,0.22)" strokeWidth="0.8"/>
        {/* Lens gloss */}
        <ellipse cx="40" cy="36.5" rx="5" ry="3.5" fill="rgba(255,255,255,0.20)"/>
        {/* Search lines inside lens */}
        <line x1="38" y1="40" x2="48" y2="40" stroke="rgba(255,255,255,0.45)" strokeWidth="1.5" strokeLinecap="round"/>
        <line x1="38" y1="43" x2="46" y2="43" stroke="rgba(255,255,255,0.32)" strokeWidth="1.5" strokeLinecap="round"/>
        {/* Handle */}
        <line x1="54" y1="53" x2="59" y2="59" stroke="rgba(0,0,0,0.35)" strokeWidth="6" strokeLinecap="round"/>
        <line x1="54" y1="53" x2="59" y2="59" stroke="url(#search-g)" strokeWidth="5" strokeLinecap="round"/>
      </svg>
    )


    /* ── POSTAL INDEX CHECKER ─ pink/rose ── */
    case 'postal': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#FBCFE8"/>
            <stop offset="50%"  stopColor="#F472B6"/>
            <stop offset="100%" stopColor="#DB2777"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#831843"/><stop offset="100%" stopColor="#500724"/>
          </linearGradient>
        </defs>
        {/* Envelope body */}
        <rect x="6" y="16" width="46" height="34" rx="6" fill="rgba(0,0,0,0.22)"/>
        <rect x="6" y="14" width="46" height="34" rx="6" fill={`url(#${p}-g)`}/>
        <rect x="6" y="14" width="46" height="34" rx="6" fill="rgba(255,255,255,0.08)"/>
        {/* Envelope flap */}
        <path d="M8 18 L29 33 L50 18" stroke="rgba(255,255,255,0.55)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
        <path d="M8 18 L29 33 L50 18 L50 22 L29 37 L8 22 Z" fill="url(#postal-s)" opacity="0.35"/>
        {/* Checkmark badge */}
        <circle cx="48" cy="46" r="13" fill="rgba(0,0,0,0.25)"/>
        <circle cx="47" cy="45" r="13" fill="url(#postal-g)"/>
        <circle cx="47" cy="45" r="13" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="1"/>
        <path d="M41 45 L45.5 49.5 L54 40" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
      </svg>
    )

    /* ── CLASSIFY ─ cyan/teal ── */
    case 'classify': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g1`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#A5F3FC"/>
            <stop offset="50%"  stopColor="#22D3EE"/>
            <stop offset="100%" stopColor="#0891B2"/>
          </linearGradient>
          <linearGradient id={`${p}-g2`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#6EE7B7"/>
            <stop offset="100%" stopColor="#059669"/>
          </linearGradient>
          <linearGradient id={`${p}-g3`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#FDE68A"/>
            <stop offset="100%" stopColor="#D97706"/>
          </linearGradient>
          <linearGradient id={`${p}-s1`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0c4a6e"/><stop offset="100%" stopColor="#082f49"/>
          </linearGradient>
          <linearGradient id={`${p}-s2`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#065f46"/><stop offset="100%" stopColor="#022c22"/>
          </linearGradient>
          <linearGradient id={`${p}-s3`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#78350f"/><stop offset="100%" stopColor="#451a03"/>
          </linearGradient>
        </defs>

        {/* Stacked 3-doc pile — back doc (amber) */}
        <Doc x={22} y={6} w={26} h={34} fold={7} gid={`${p}-g3`} sid={`${p}-s3`}/>
        <Lines x={27} y={16} w={16} count={3} gap={5} opacity={0.40}/>

        {/* Middle doc (green) */}
        <Doc x={14} y={13} w={26} h={34} fold={7} gid={`${p}-g2`} sid={`${p}-s2`}/>
        <Lines x={19} y={23} w={16} count={3} gap={5} opacity={0.40}/>

        {/* Front doc (cyan) */}
        <Doc x={6} y={20} w={26} h={34} fold={7} gid={`${p}-g1`} sid={`${p}-s1`}/>
        <Lines x={11} y={30} w={16} count={3} gap={5} opacity={0.55}/>

        {/* Search / magnifier badge */}
        <circle cx="46" cy="46" r="14" fill="rgba(0,0,0,0.25)"/>
        <circle cx="45" cy="45" r="14" fill="url(#classify-g1)" opacity="0.97"/>
        <circle cx="45" cy="45" r="14" fill="rgba(255,255,255,0.10)"/>
        {/* Lens */}
        <circle cx="43" cy="43" r="6" stroke="white" strokeWidth="2.5" fill="none" opacity="0.95"/>
        {/* Handle */}
        <line x1="47.5" y1="47.5" x2="52" y2="52" stroke="white" strokeWidth="2.8"
              strokeLinecap="round" opacity="0.95"/>
        {/* Lines inside lens (classification symbol) */}
        <line x1="40.5" y1="42" x2="45.5" y2="42" stroke="white" strokeWidth="1.5"
              strokeLinecap="round" opacity="0.80"/>
        <line x1="40.5" y1="44.5" x2="44" y2="44.5" stroke="white" strokeWidth="1.5"
              strokeLinecap="round" opacity="0.65"/>
      </svg>
    )

    /* ── PROTECT ─ gold/amber ── */
    case 'protect': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#FEF3C7"/>
            <stop offset="45%"  stopColor="#FCD34D"/>
            <stop offset="100%" stopColor="#D97706"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#92400E"/><stop offset="100%" stopColor="#451a03"/>
          </linearGradient>
          <linearGradient id={`${p}-shackle`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#FDE68A"/>
            <stop offset="100%" stopColor="#F59E0B"/>
          </linearGradient>
          <radialGradient id={`${p}-orb`} cx="40%" cy="30%" r="55%">
            <stop offset="0%"   stopColor="rgba(254,243,199,0.85)"/>
            <stop offset="100%" stopColor="rgba(217,119,6,0.0)"/>
          </radialGradient>
        </defs>

        {/* Ambient shadow */}
        <ellipse cx="32" cy="62" rx="19" ry="3" fill="rgba(0,0,0,0.28)"/>

        {/* Lock body — 3D block */}
        {/* Right side face */}
        <polygon points="50,28 54,32 54,56 50,52" fill="url(#protect-s)" opacity="0.9"/>
        {/* Bottom face */}
        <polygon points="14,52 18,56 54,56 50,52" fill="url(#protect-s)" opacity="0.75"/>
        {/* Main face */}
        <rect x="14" y="28" width="36" height="24" rx="4" fill="url(#protect-g)"/>
        {/* Gloss overlay */}
        <rect x="14" y="28" width="36" height="10" rx="4" fill="rgba(255,255,255,0.20)"/>
        {/* Specular streak */}
        <rect x="17" y="30" width="5" height="14" rx="2.5" fill="rgba(255,255,255,0.22)"/>
        {/* Left edge highlight */}
        <rect x="14" y="28" width="2" height="24" rx="1" fill="rgba(255,255,255,0.25)"/>

        {/* Shackle (arch) — 3D tube effect */}
        {/* Shackle right side depth */}
        <path d="M41 32 Q45 22 45 18 Q45 8 32 8 Q19 8 19 18 Q19 22 23 32"
          stroke="#92400E" strokeWidth="7" fill="none" strokeLinecap="round"
          opacity="0.6" transform="translate(3,3)"/>
        {/* Shackle main */}
        <path d="M41 32 Q45 22 45 18 Q45 8 32 8 Q19 8 19 18 Q19 22 23 32"
          stroke="url(#protect-shackle)" strokeWidth="7" fill="none"
          strokeLinecap="round"/>
        {/* Shackle inner gloss */}
        <path d="M41 32 Q45 22 45 18 Q45 8 32 8 Q19 8 19 18 Q19 22 23 32"
          stroke="rgba(255,255,255,0.30)" strokeWidth="2.5" fill="none"
          strokeLinecap="round"/>

        {/* Glow orb */}
        <ellipse cx="30" cy="38" rx="14" ry="10" fill="url(#protect-orb)" opacity="0.5"/>

        {/* Keyhole */}
        <circle cx="32" cy="38" r="5" fill="rgba(0,0,0,0.30)"/>
        <circle cx="32" cy="37.5" r="5" fill="#92400E" opacity="0.7"/>
        <circle cx="32" cy="37.5" r="2.8" fill="rgba(0,0,0,0.55)"/>
        <rect x="30.5" y="40" width="3" height="5" rx="1" fill="rgba(0,0,0,0.50)"/>

        {/* Tiny sparkle accents */}
        <circle cx="52" cy="24" r="1.8" fill="#FDE68A" opacity="0.7"
          style={{ filter: 'drop-shadow(0 0 2px rgba(252,211,77,0.9))' }}/>
        <circle cx="11" cy="44" r="1.4" fill="#FCD34D" opacity="0.55"
          style={{ filter: 'drop-shadow(0 0 2px rgba(252,211,77,0.8))' }}/>
      </svg>
    )

    /* ── ENHANCE ─ violet/purple ── */
    case 'enhance': return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%"   stopColor="#DDD6FE"/>
            <stop offset="50%"  stopColor="#A78BFA"/>
            <stop offset="100%" stopColor="#6D28D9"/>
          </linearGradient>
          <linearGradient id={`${p}-s`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4c1d95"/><stop offset="100%" stopColor="#2e1065"/>
          </linearGradient>
          <linearGradient id={`${p}-glow`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%"   stopColor="#F0ABFC"/>
            <stop offset="100%" stopColor="#C084FC"/>
          </linearGradient>
          <radialGradient id={`${p}-orb`} cx="50%" cy="35%" r="60%">
            <stop offset="0%"   stopColor="#F5D0FE" stopOpacity="0.9"/>
            <stop offset="60%"  stopColor="#C084FC" stopOpacity="0.7"/>
            <stop offset="100%" stopColor="#7C3AED" stopOpacity="0.0"/>
          </radialGradient>
          <filter id={`${p}-blur`}>
            <feGaussianBlur stdDeviation="2.5" result="blur"/>
            <feComposite in="SourceGraphic" in2="blur" operator="over"/>
          </filter>
        </defs>

        {/* Document base */}
        <Doc x={8} y={4} w={40} h={52} fold={10} gid={`${p}-g`} sid={`${p}-s`}/>
        {/* Muted lines on doc */}
        <Lines x={14} y={17} w={26} count={3} gap={6} opacity={0.35}/>

        {/* Glow orb behind sparkles */}
        <ellipse cx="36" cy="30" rx="18" ry="18" fill={`url(#${p}-orb)`} opacity="0.6"/>

        {/* Big center star */}
        <path
          d="M36 14 L38.8 23.2 L48 26 L38.8 28.8 L36 38 L33.2 28.8 L24 26 L33.2 23.2 Z"
          fill="white" opacity="0.95"
          style={{ filter: 'drop-shadow(0 0 5px rgba(196,132,252,0.9))' }}
        />

        {/* Small top-right sparkle */}
        <path
          d="M50 10 L51.2 14.8 L56 16 L51.2 17.2 L50 22 L48.8 17.2 L44 16 L48.8 14.8 Z"
          fill="white" opacity="0.80"
          style={{ filter: 'drop-shadow(0 0 3px rgba(196,132,252,0.8))' }}
        />

        {/* Small bottom-left sparkle */}
        <path
          d="M20 42 L21 45.8 L24.8 46.8 L21 47.8 L20 51.6 L19 47.8 L15.2 46.8 L19 45.8 Z"
          fill="rgba(255,255,255,0.70)"
          style={{ filter: 'drop-shadow(0 0 2px rgba(196,132,252,0.7))' }}
        />

        {/* Tiny dot accents */}
        <circle cx="52" cy="36" r="2.2" fill="rgba(255,255,255,0.55)"
          style={{ filter: 'drop-shadow(0 0 2px rgba(196,132,252,0.9))' }}/>
        <circle cx="14" cy="34" r="1.5" fill="rgba(255,255,255,0.4)"
          style={{ filter: 'drop-shadow(0 0 2px rgba(196,132,252,0.8))' }}/>
        <circle cx="44" cy="48" r="1.8" fill="rgba(255,255,255,0.45)"
          style={{ filter: 'drop-shadow(0 0 2px rgba(196,132,252,0.7))' }}/>
      </svg>
    )

    default: return (
      <svg width="64" height="64" viewBox="0 0 64 64" fill="none">
        <defs>
          <linearGradient id={`${p}-g`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#818CF8"/><stop offset="100%" stopColor="#4F46E5"/>
          </linearGradient>
        </defs>
        <rect x="8" y="6" width="40" height="52" rx="5" fill={`url(#${p}-g)`}/>
      </svg>
    )
  }
}

// ─── Inline SVG icons ─────────────────────────────────────────────────────────
function UploadIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none">
      <path d="M7.5 1.5V10M7.5 1.5L4.5 4.5M7.5 1.5L10.5 4.5"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
      <path d="M2 10.5V13H13V10.5"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
    </svg>
  )
}
function LockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
      <rect x="2" y="5" width="8" height="6" rx="1.5" stroke="currentColor" strokeWidth="1.3"/>
      <path d="M4 5V3.5C4 2.12 5.34 1 6 1C6.66 1 8 2.12 8 3.5V5"
        stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/>
    </svg>
  )
}

// ─── LandingPage ──────────────────────────────────────────────────────────────
export default function LandingPage({ onSelectTool, onUploadPdf }) {
  const handleCardMouseMove = useCallback((e) => {
    const card = e.currentTarget
    const rect = card.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const cx = rect.width / 2
    const cy = rect.height / 2
    card.style.transform = `rotateX(${((y - cy) / cy) * -5}deg) rotateY(${((x - cx) / cx) * 5}deg) translateZ(6px)`
  }, [])

  const handleCardMouseLeave = useCallback((e) => {
    e.currentTarget.style.transform = ''
  }, [])

  return (
    <div className="lp-root">

      {/* ── Hero ── */}
      <section className="lp-hero">
        <div className="lp-hero-left">
          <h1 className="lp-hero-h1">Швидка робота з PDF</h1>
          <div className="lp-hero-grad">красиво, просто, професійно</div>
          <p className="lp-hero-sub">
            Усі необхідні інструменти для роботи з PDF у одному місці.
          </p>
          <div className="lp-hero-cta">
            <button className="lp-btn-upload" onClick={() => onUploadPdf ? onUploadPdf() : onSelectTool('merge')}>
              <UploadIcon />
              Завантажити PDF
            </button>
          </div>
          <div className="lp-hero-lock">
            <LockIcon />
            <span>Ваші файли захищені та ніколи не зберігаються без вашого дозволу.</span>
          </div>
        </div>

        {/* Device illustration */}
        <div className="lp-hero-device" aria-hidden="true">
          <div className="lp-device-body">
            <div className="lp-device-line lp-device-line--green" />
            <div className="lp-device-line lp-device-line--dim" />
            <div className="lp-device-line lp-device-line--dim" style={{ width: '60%' }} />
            <div className="lp-device-line lp-device-line--teal" style={{ marginTop: 8 }} />
            <div className="lp-device-line lp-device-line--dim" style={{ width: '50%' }} />
            <div className="lp-device-line lp-device-line--purple" />
            <div className="lp-device-cta-bar" />
          </div>
          <div className="lp-device-glow" />
          <span className="lp-pdf-badge lp-pdf-badge--1">📄 PDF</span>
          <span className="lp-pdf-badge lp-pdf-badge--2">✓ Готово</span>
          <span className="lp-pdf-badge lp-pdf-badge--3">⚡ Швидко</span>
        </div>
      </section>

      {/* ── Stats ── */}
      <div className="lp-stats">

        {/* До 300 файлів */}
        <div className="lp-stat">
          <div className="lp-stat-icon lp-stat-icon--green">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <rect x="2" y="3" width="10" height="13" rx="2" fill="rgba(34,197,94,0.25)" stroke="rgba(34,197,94,0.7)" strokeWidth="1.2"/>
              <rect x="5" y="1" width="10" height="13" rx="2" fill="rgba(34,197,94,0.40)" stroke="rgba(34,197,94,0.85)" strokeWidth="1.2"/>
              <line x1="7.5" y1="5.5" x2="12.5" y2="5.5" stroke="white" strokeWidth="1" opacity="0.7" strokeLinecap="round"/>
              <line x1="7.5" y1="7.5" x2="11.5" y2="7.5" stroke="white" strokeWidth="1" opacity="0.5" strokeLinecap="round"/>
              <line x1="7.5" y1="9.5" x2="13"   y2="9.5" stroke="white" strokeWidth="1" opacity="0.35" strokeLinecap="round"/>
            </svg>
          </div>
          <div className="lp-stat-info">
            <div className="lp-stat-num">до {DESKTOP_LIMITS.MAX_FILES_COUNT} файлів</div>
            <div className="lp-stat-label">Одночасно в сесії</div>
          </div>
        </div>

        {/* 1500 МБ пам'яті */}
        <div className="lp-stat">
          <div className="lp-stat-icon lp-stat-icon--yellow">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <rect x="2" y="5" width="14" height="9" rx="2" fill="rgba(234,179,8,0.20)" stroke="rgba(234,179,8,0.80)" strokeWidth="1.2"/>
              <rect x="4" y="7.5" width="3" height="4" rx="0.8" fill="rgba(234,179,8,0.75)"/>
              <rect x="7.5" y="7.5" width="3" height="4" rx="0.8" fill="rgba(234,179,8,0.55)"/>
              <rect x="11" y="7.5" width="3" height="4" rx="0.8" fill="rgba(234,179,8,0.35)"/>
              <rect x="6" y="3.5" width="2" height="1.5" rx="0.5" fill="rgba(234,179,8,0.7)"/>
              <rect x="10" y="3.5" width="2" height="1.5" rx="0.5" fill="rgba(234,179,8,0.7)"/>
            </svg>
          </div>
          <div className="lp-stat-info">
            <div className="lp-stat-num">{DESKTOP_LIMITS.MAX_TOTAL_SIZE_MB} МБ</div>
            <div className="lp-stat-label">Пам'ять сесії</div>
          </div>
        </div>

      </div>

      {/* ── Tools section ── */}
      <div className="lp-tools-section">
        <div className="lp-section-hdr">
          <h2 className="lp-section-title">Інструменти PDF</h2>
          <p className="lp-section-sub">Оберіть потрібний інструмент для роботи з документами</p>
        </div>

        <div className="lp-grid">
          {TOOLS.map(tool => (
            <button
              key={tool.id}
              className="lp-card"
              onClick={() => onSelectTool(tool.id)}
              onMouseMove={handleCardMouseMove}
              onMouseLeave={handleCardMouseLeave}
              style={{ '--tool-accent': tool.badgeColor }}
            >
              <div
                className="lp-card-icon"
                style={{ background: tool.badgeBg || 'rgba(74,222,128,0.12)' }}
              >
                <ToolIcon toolId={tool.id} color={tool.badgeColor} />
              </div>
              <div className="lp-card-body">
                <div className="lp-card-name">{tool.name}</div>
                <div className="lp-card-desc">{tool.description}</div>
              </div>
              <div className="lp-card-arr" aria-hidden="true">→</div>
            </button>
          ))}
        </div>
      </div>


    </div>
  )
}
