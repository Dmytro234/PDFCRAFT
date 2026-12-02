export default function PDFCraftLogo({ onClick }) {
  const handleClick = (e) => {
    e.preventDefault()
    if (onClick) onClick()
  }

  return (
    <a
      className="tool-nav-brand tool-nav-brand--big"
      href="#"
      onClick={handleClick}
      title="PDFCraft — на головну"
    >
      <div className="brand-mark brand-mark--big" aria-hidden="true">
        <svg width="36" height="36" viewBox="0 0 26 26" fill="none" xmlns="http://www.w3.org/2000/svg">
          <defs>
            {/* Front face gradient — brighter, higher-contrast stops */}
            <linearGradient id="p-front2" x1="2" y1="1" x2="12" y2="25" gradientUnits="userSpaceOnUse">
              <stop offset="0%"   stopColor="#86EFAC"/>
              <stop offset="45%"  stopColor="#22C55E"/>
              <stop offset="100%" stopColor="#0F5132"/>
            </linearGradient>

            {/* Right extrude */}
            <linearGradient id="p-right2" x1="14" y1="1" x2="17" y2="25" gradientUnits="userSpaceOnUse">
              <stop offset="0%"   stopColor="#15803D"/>
              <stop offset="100%" stopColor="#0B3A20"/>
            </linearGradient>

            {/* Bottom extrude */}
            <linearGradient id="p-bot2" x1="2" y1="22" x2="14" y2="26" gradientUnits="userSpaceOnUse">
              <stop offset="0%"   stopColor="#0B3A20"/>
              <stop offset="100%" stopColor="#072617"/>
            </linearGradient>

            {/* Gloss */}
            <linearGradient id="p-gloss2" x1="2" y1="1" x2="8" y2="10" gradientUnits="userSpaceOnUse">
              <stop offset="0%"   stopColor="white" stopOpacity="0.55"/>
              <stop offset="100%" stopColor="white" stopOpacity="0.00"/>
            </linearGradient>

            {/* Outer glow ring for extra contrast against any background */}
            <radialGradient id="p-halo" cx="50%" cy="50%" r="50%">
              <stop offset="60%" stopColor="#22C55E" stopOpacity="0"/>
              <stop offset="100%" stopColor="#22C55E" stopOpacity="0.35"/>
            </radialGradient>

            <filter id="p-shadow2" x="-40%" y="-30%" width="200%" height="180%">
              <feDropShadow dx="0" dy="3.5" stdDeviation="3" floodColor="#04140a" floodOpacity="0.65"/>
            </filter>
          </defs>

          {/* Soft halo behind the mark for contrast on any background */}
          <circle cx="9.5" cy="12.5" r="13" fill="url(#p-halo)"/>

          {/* ── 3D extrude layer (right side) ── */}
          <path d="M13 2.5 L16 4 L16 23.5 L13 22 Z" fill="url(#p-right2)"/>
          <path d="M13 2.5 L16 4 L16 8 L13 6.5 Z" fill="#1f9150" opacity="0.65"/>
          <path d="M3 22 L13 22 L16 23.5 L5.5 23.5 Z" fill="url(#p-bot2)"/>

          {/* ── Front face of letter P ── */}
          <g filter="url(#p-shadow2)">
            <rect x="3" y="2.5" width="3.2" height="19.5" rx="0.5" fill="url(#p-front2)"/>
            <path d="
              M 6.2 2.5
              L 10.5 2.5
              C 14.5 2.5 14.5 11.5 10.5 11.5
              L 6.2 11.5
              Z
            " fill="url(#p-front2)"/>
            <path d="
              M 6.2 4.8
              L 9.8 4.8
              C 12.2 4.8 12.2 9.2 9.8 9.2
              L 6.2 9.2
              Z
            " fill="#04140a" opacity="0.86"/>
          </g>

          {/* ── Gloss overlay on front ── */}
          <rect x="3" y="2.5" width="3.2" height="9" rx="0.5" fill="url(#p-gloss2)"/>
          <path d="M 6.2 2.5 L 10.5 2.5 C 14.5 2.5 14.5 7 11 7.5 L 6.2 6 Z"
            fill="url(#p-gloss2)" opacity="0.8"/>

          {/* ── Top edge highlight ── */}
          <line x1="3" y1="2.6" x2="13" y2="2.6"
            stroke="rgba(255,255,255,0.6)" strokeWidth="0.8" strokeLinecap="round"/>
          <line x1="13" y1="2.6" x2="16" y2="4.1"
            stroke="rgba(255,255,255,0.30)" strokeWidth="0.7" strokeLinecap="round"/>
        </svg>
      </div>

      <span className="brand-name brand-name--big">
        <span className="brand-pdf">PDF</span><span className="brand-craft">Craft</span>
      </span>
    </a>
  )
}
