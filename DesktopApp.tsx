import React, { useRef, useState, useEffect } from 'react';
import { motion } from 'framer-motion';

// ─── Global styles (CSS vars, pseudo-elements, fonts) ───────────────────────
const STYLES = `
  @import url('https://fonts.googleapis.com/css2?family=Syne:wght@400;600;700;800&family=DM+Sans:ital,opsz,wght@0,9..40,300;0,9..40,400;0,9..40,500;0,9..40,600;1,9..40,400&display=swap');

  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  :root {
    --bg-base:      #0a0a0a;
    --bg-panel:     #111111;
    --bg-card:      #161616;
    --bg-hover:     #1c1c1c;
    --border:       #2a2a2a;
    --border-hover: #333333;
    --green:        #22c55e;
    --green-dim:    rgba(34,197,94,0.12);
    --text-1:       #ffffff;
    --text-2:       #a3a3a3;
    --text-3:       #525252;
  }

  html, body, #root {
    height: 100%;
    background: var(--bg-base);
    color: var(--text-1);
    font-family: 'DM Sans', sans-serif;
    font-size: 14px;
    -webkit-font-smoothing: antialiased;
  }

  /* scrollbar */
  ::-webkit-scrollbar { width: 4px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: #2a2a2a; border-radius: 4px; }

  /* card top-edge glow pseudo-element */
  .tool-card {
    position: relative;
    overflow: hidden;
    cursor: pointer;
    will-change: transform;
  }
  .tool-card::before {
    content: '';
    position: absolute;
    top: 0; left: 0; right: 0;
    height: 1px;
    background: linear-gradient(90deg, transparent, rgba(34,197,94,0.4), transparent);
    opacity: 0;
    transition: opacity 200ms ease;
    z-index: 2;
  }
  .tool-card:hover::before { opacity: 1; }
  .tool-card .card-arrow {
    opacity: 0;
    transition: opacity 200ms ease;
    color: var(--green);
  }
  .tool-card:hover .card-arrow { opacity: 1; }

  /* chat pulse */
  @keyframes pulse-chat {
    0%, 100% { transform: scale(1); }
    50%       { transform: scale(1.08); }
  }
  .chat-btn { animation: pulse-chat 2s infinite ease-in-out; }
`;

// ─── Inline SVG Icons (Tabler outline style) ────────────────────────────────
const SvgIcon = ({ d, size = 18, style }: { d: string | string[]; size?: number; style?: React.CSSProperties }) => (
  <svg
    width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"
    style={style}
    dangerouslySetInnerHTML={{ __html: Array.isArray(d) ? d.join('') : d }}
  />
);

const ICONS = {
  home:    `<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>`,
  merge:   `<rect x="3" y="5" width="18" height="4" rx="1"/><rect x="3" y="15" width="18" height="4" rx="1"/><path d="M12 9v6M9 12l3 3 3-3"/>`,
  split:   `<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M19.5 4.5l-11 11M14 14.5l5.5 5.5M8.5 8.5l3.5 3.5"/>`,
  files:   `<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v5h5"/><line x1="9" y1="13" x2="15" y2="13"/><line x1="9" y1="17" x2="15" y2="17"/>`,
  tag:     `<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>`,
  archive: `<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5" rx="1"/><line x1="10" y1="12" x2="14" y2="12"/>`,
  refresh: `<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>`,
  nums:    `<line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-2-2-2"/>`,
  pencil:  `<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>`,
  search:  `<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>`,
  arrow:   `<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>`,
  shield:  `<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>`,
  message: `<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>`,
  moon:    `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`,
  sun:     `<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>`,
  chevron: `<polyline points="9 18 15 12 9 6"/>`,
  user:    `<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>`,
};

// ─── Types ───────────────────────────────────────────────────────────────────
interface Tool {
  id: string;
  title: string;
  desc: string;
  iconKey: keyof typeof ICONS;
  bg: string;
  color: string;
}

interface NavItem {
  id: string;
  label: string;
  iconKey: keyof typeof ICONS;
}

// ─── Data ────────────────────────────────────────────────────────────────────
const TOOLS: Tool[] = [
  { id: 'merge',   title: 'Об'єднати PDF',    desc: 'Злийте кілька PDF-файлів в один документ',         iconKey: 'merge',   bg: 'rgba(34,197,94,0.12)',   color: '#22c55e' },
  { id: 'split',   title: 'Розбити PDF',      desc: 'Розділіть файл на частини або окремі сторінки',    iconKey: 'split',   bg: 'rgba(239,68,68,0.12)',   color: '#ef4444' },
  { id: 'pages',   title: 'Вибрати сторінки', desc: 'Витягніть або видаліть потрібні сторінки',         iconKey: 'files',   bg: 'rgba(59,130,246,0.12)',  color: '#3b82f6' },
  { id: 'rename',  title: 'Перейменувати',    desc: 'Пакетне перейменування PDF з ID або префіксом',   iconKey: 'tag',     bg: 'rgba(168,85,247,0.12)',  color: '#a855f7' },
  { id: 'compress',title: 'Стиснути PDF',     desc: 'Зменшіть розмір файлу без втрати якості',          iconKey: 'archive', bg: 'rgba(249,115,22,0.12)',  color: '#f97316' },
  { id: 'convert', title: 'Конвертер',        desc: 'PDF ↔ DOCX, зображення та офісні формати',        iconKey: 'refresh', bg: 'rgba(20,184,166,0.12)',  color: '#14b8a6' },
  { id: 'nums',    title: 'Нумерація',        desc: 'Додайте номери сторінок у будь-яку позицію',       iconKey: 'nums',    bg: 'rgba(234,179,8,0.12)',   color: '#eab308' },
  { id: 'edit',    title: 'Редактор PDF',     desc: 'Анотації, виділення, підписи та текстові блоки',  iconKey: 'pencil',  bg: 'rgba(236,72,153,0.12)',  color: '#ec4899' },
  { id: 'search',  title: 'Пошук у PDF',      desc: 'Знайдіть текст одразу в кількох документах',      iconKey: 'search',  bg: 'rgba(99,102,241,0.12)',  color: '#6366f1' },
];

const NAV_ITEMS: NavItem[] = [
  { id: 'home',    label: 'Головна',          iconKey: 'home'    },
  { id: 'merge',   label: 'Об'єднати',        iconKey: 'merge'   },
  { id: 'split',   label: 'Розбити',          iconKey: 'split'   },
  { id: 'pages',   label: 'Сторінки',         iconKey: 'files'   },
  { id: 'rename',  label: 'Перейменувати',    iconKey: 'tag'     },
  { id: 'compress',label: 'Стиснути',         iconKey: 'archive' },
  { id: 'convert', label: 'Конвертер',        iconKey: 'refresh' },
  { id: 'nums',    label: 'Нумерація',        iconKey: 'nums'    },
  { id: 'edit',    label: 'Редактор',         iconKey: 'pencil'  },
  { id: 'search',  label: 'Пошук',            iconKey: 'search'  },
];

// ─── ToolCard ────────────────────────────────────────────────────────────────
function ToolCard({ tool, index }: { tool: Tool; index: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, on: false });

  const onMove = (e: React.MouseEvent) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const rx = ((e.clientY - r.top) / r.height - 0.5) * -10;
    const ry = ((e.clientX - r.left) / r.width - 0.5) * 10;
    setTilt({ rx, ry, on: true });
  };

  const onLeave = () => setTilt({ rx: 0, ry: 0, on: false });

  const transform = tilt.on
    ? `perspective(800px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateZ(12px) scale(1.02)`
    : 'perspective(800px) rotateX(0deg) rotateY(0deg) translateZ(0px) scale(1)';

  return (
    <motion.div
      ref={ref}
      className="tool-card"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: 'easeOut', delay: index * 0.05 }}
      onMouseMove={onMove}
      onMouseLeave={onLeave}
      style={{
        background: 'var(--bg-card)',
        border: '1px solid var(--border)',
        borderRadius: 14,
        padding: '22px 20px',
        transform,
        transition: 'transform 200ms cubic-bezier(0.23,1,0.32,1), border-color 200ms',
        ...(tilt.on ? { borderColor: 'var(--border-hover)' } : {}),
      }}
    >
      {/* arrow — top-right */}
      <div className="card-arrow" style={{ position: 'absolute', top: 16, right: 16 }}>
        <SvgIcon d={ICONS.arrow} size={15} />
      </div>

      {/* icon badge */}
      <div style={{
        width: 46, height: 46, borderRadius: 12,
        background: tool.bg,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        marginBottom: 14,
        color: tool.color,
      }}>
        <SvgIcon d={ICONS[tool.iconKey]} size={20} />
      </div>

      {/* title */}
      <div style={{
        fontFamily: 'Syne, sans-serif',
        fontWeight: 600,
        fontSize: 14,
        color: 'var(--text-1)',
        marginBottom: 6,
      }}>
        {tool.title}
      </div>

      {/* description */}
      <div style={{
        fontFamily: 'DM Sans, sans-serif',
        fontSize: 12.5,
        color: 'var(--text-3)',
        lineHeight: 1.55,
      }}>
        {tool.desc}
      </div>
    </motion.div>
  );
}

// ─── Logo ────────────────────────────────────────────────────────────────────
function Logo() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 8px' }}>
      {/* green square icon */}
      <div style={{
        width: 32, height: 32, borderRadius: 8,
        background: 'var(--green)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        flexShrink: 0,
      }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
          <polyline points="14 2 14 8 20 8"/>
        </svg>
      </div>
      <span style={{
        fontFamily: 'Syne, sans-serif',
        fontWeight: 700,
        fontSize: 16,
        color: 'var(--text-1)',
        letterSpacing: '-0.2px',
      }}>
        <span style={{ fontWeight: 800 }}>PDF</span>Craft
      </span>
    </div>
  );
}

// ─── Sidebar ─────────────────────────────────────────────────────────────────
function Sidebar({ active, onNav }: { active: string; onNav: (id: string) => void }) {
  return (
    <aside style={{
      width: 220,
      minWidth: 220,
      height: '100vh',
      background: 'var(--bg-panel)',
      borderRight: '1px solid var(--border)',
      display: 'flex',
      flexDirection: 'column',
      position: 'fixed',
      left: 0, top: 0,
      zIndex: 10,
    }}>
      {/* logo row */}
      <div style={{ padding: '18px 12px 14px' }}>
        <Logo />
      </div>

      {/* divider */}
      <div style={{ height: 1, background: 'var(--border)', margin: '0 12px 8px' }} />

      {/* nav */}
      <nav style={{ flex: 1, padding: '4px 8px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
        {NAV_ITEMS.map(item => {
          const isActive = item.id === active;
          return (
            <button
              key={item.id}
              onClick={() => onNav(item.id)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '8px 10px',
                borderRadius: 8,
                border: 'none',
                cursor: 'pointer',
                background: isActive ? 'var(--green-dim)' : 'transparent',
                color: isActive ? 'var(--green)' : 'var(--text-2)',
                fontFamily: 'DM Sans, sans-serif',
                fontSize: 13.5,
                fontWeight: isActive ? 500 : 400,
                textAlign: 'left',
                width: '100%',
                transition: 'background 150ms, color 150ms',
              }}
              onMouseEnter={e => { if (!isActive) (e.currentTarget as HTMLButtonElement).style.background = 'var(--bg-hover)'; }}
              onMouseLeave={e => { if (!isActive) (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
            >
              <SvgIcon d={ICONS[item.iconKey]} size={16} />
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* memory bar */}
      <div style={{ padding: '12px 16px 16px', borderTop: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
          <span style={{ fontFamily: 'DM Sans, sans-serif', fontSize: 11, fontWeight: 500, letterSpacing: '0.06em', color: 'var(--text-3)', textTransform: 'uppercase' }}>
            Пам'ять
          </span>
          <span style={{ fontFamily: 'DM Sans, sans-serif', fontSize: 11, color: 'var(--text-3)' }}>
            0 / 1500 МБ
          </span>
        </div>
        <div style={{ height: 3, borderRadius: 99, background: 'var(--bg-hover)', overflow: 'hidden' }}>
          <div style={{ width: '2%', height: '100%', background: 'var(--green)', borderRadius: 99 }} />
        </div>
      </div>
    </aside>
  );
}

// ─── Topbar ──────────────────────────────────────────────────────────────────
function Topbar({ active, darkMode, onToggleTheme }: { active: string; darkMode: boolean; onToggleTheme: () => void }) {
  const label = NAV_ITEMS.find(n => n.id === active)?.label ?? 'Головна';
  return (
    <header style={{
      height: 56,
      background: 'var(--bg-panel)',
      borderBottom: '1px solid var(--border)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '0 20px',
      position: 'sticky',
      top: 0,
      zIndex: 5,
    }}>
      {/* breadcrumb */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-3)', fontSize: 13 }}>
        <span>PDFCraft</span>
        <SvgIcon d={ICONS.chevron} size={13} />
        <span style={{ color: 'var(--text-1)' }}>{label}</span>
      </div>

      {/* right cluster */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {/* plan badge */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 5,
          padding: '5px 14px',
          borderRadius: 20,
          border: '1px solid rgba(34,197,94,0.25)',
          background: 'rgba(34,197,94,0.1)',
          color: 'var(--green)',
          fontFamily: 'DM Sans, sans-serif',
          fontSize: 12.5,
          fontWeight: 500,
        }}>
          <SvgIcon d={ICONS.shield} size={13} />
          Джарвіс
        </div>

        {/* theme toggle */}
        <button
          onClick={onToggleTheme}
          style={{
            width: 34, height: 34,
            borderRadius: 8,
            border: '1px solid #2a2a2a',
            background: '#1c1c1c',
            cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            color: 'var(--text-2)',
          }}
        >
          <SvgIcon d={darkMode ? ICONS.sun : ICONS.moon} size={15} />
        </button>

        {/* avatar */}
        <div style={{
          width: 32, height: 32, borderRadius: '50%',
          background: 'var(--bg-hover)',
          border: '1px solid var(--border)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: 'var(--text-2)',
        }}>
          <SvgIcon d={ICONS.user} size={15} />
        </div>
      </div>
    </header>
  );
}

// ─── Home Screen ─────────────────────────────────────────────────────────────
function HomeScreen() {
  return (
    <div style={{ padding: '32px 28px' }}>
      {/* page header */}
      <div style={{ marginBottom: 28 }}>
        <h1 style={{
          fontFamily: 'Syne, sans-serif',
          fontWeight: 700,
          fontSize: 24,
          color: 'var(--text-1)',
          letterSpacing: '-0.5px',
          marginBottom: 8,
        }}>
          Що зробимо сьогодні?
        </h1>
        <p style={{
          fontFamily: 'DM Sans, sans-serif',
          fontSize: 14,
          color: 'var(--text-3)',
          lineHeight: 1.5,
        }}>
          Виберіть інструмент або перетягніть PDF у будь-яке місце вікна
        </p>
      </div>

      {/* tool grid */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(3, 1fr)',
        gap: 14,
        perspective: 800,
      }}>
        {TOOLS.map((tool, i) => (
          <ToolCard key={tool.id} tool={tool} index={i} />
        ))}
      </div>
    </div>
  );
}

// ─── App ─────────────────────────────────────────────────────────────────────
export default function App() {
  const [active, setActive] = useState('home');
  const [dark, setDark] = useState(true);

  // inject styles once
  useEffect(() => {
    const tag = document.createElement('style');
    tag.textContent = STYLES;
    document.head.prepend(tag);
    return () => tag.remove();
  }, []);

  return (
    <div style={{ display: 'flex', height: '100vh', background: 'var(--bg-base)', overflow: 'hidden' }}>
      <Sidebar active={active} onNav={setActive} />

      {/* main column, offset by sidebar */}
      <div style={{ marginLeft: 220, flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <Topbar active={active} darkMode={dark} onToggleTheme={() => setDark(d => !d)} />
        <main style={{ flex: 1, overflowY: 'auto' }}>
          <HomeScreen />
        </main>
      </div>

      {/* floating chat button */}
      <button
        className="chat-btn"
        style={{
          position: 'fixed',
          bottom: 24,
          right: 24,
          width: 44,
          height: 44,
          borderRadius: '50%',
          background: 'var(--green)',
          border: 'none',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#000',
          boxShadow: '0 4px 24px rgba(34,197,94,0.35)',
          zIndex: 100,
        }}
      >
        <SvgIcon d={ICONS.message} size={18} />
      </button>
    </div>
  );
}
