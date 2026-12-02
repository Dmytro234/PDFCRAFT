/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,jsx,ts,tsx}',
  ],
  darkMode: ['attribute', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        // ── Brand accent ──
        indigo: {
          50:  '#eef2ff',
          100: '#e0e7ff',
          200: '#c7d2fe',
          300: '#a5b4fc',
          400: '#818cf8',
          500: '#6366f1',
          600: '#4f46e5',
          700: '#4338ca',
          800: '#3730a3',
          900: '#312e81',
        },
        // ── Dark theme surfaces ──
        space: {
          50:  '#e8eaf4',
          100: '#bec3e0',
          200: '#9198cb',
          300: '#6570b7',
          400: '#3f50a5',
          500: '#2a3a91',
          base:  '#04060f',
          900:   '#04060f',
          800:   '#090d1c',
          700:   '#0e1428',
          600:   '#141c35',
          500:   '#1c2645',
        },
        // ── Slate for light theme ──
        slate: {
          50:  '#f8fafc',
          100: '#f1f5f9',
          200: '#e2e8f0',
          300: '#cbd5e1',
          400: '#94a3b8',
          500: '#64748b',
          600: '#475569',
          700: '#334155',
          800: '#1e293b',
          900: '#0f172a',
        },
      },
      spacing: {
        // nav sidebar width
        'sidebar': '200px',
        'sidebar-sm': '64px',
        // header height
        'header': '52px',
      },
      borderRadius: {
        'card': '16px',
        'btn':  '9999px',
        'tool': '10px',
      },
      boxShadow: {
        'card-dark':  '0 2px 20px rgba(0,0,0,0.4)',
        'card-light': '0 1px 8px rgba(26,29,46,0.08)',
        'btn-indigo': '0 4px 14px rgba(99,102,241,0.40)',
        'glow-blue':  '0 0 40px rgba(96,165,250,0.10)',
      },
      fontFamily: {
        sans:    ['Inter', 'system-ui', 'sans-serif'],
        display: ['Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
  // ensure dynamic class combos are never purged
  safelist: [
    'flex', 'items-center', 'gap-2', 'gap-2.5', 'gap-3', 'gap-0.5',
    'px-3', 'px-4', 'py-2.5', 'py-3', 'py-1.5',
    'rounded-lg', 'rounded-full',
    'w-full', 'ml-auto', 'flex-shrink-0', 'justify-center',
    'text-sm', 'font-medium', 'font-semibold',
    'transition-all', 'duration-150',
    'flex-col', 'my-1.5', 'mx-1',
    { pattern: /^w-\[/ },
  ],
}
