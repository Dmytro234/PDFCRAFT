// ─── Tools configuration ──────────────────────────────────────────────────────
// Central registry for all PDFCraft tools — used by landing page, search, etc.

const ALL_TOOLS = [
  // ── Файли ────────────────────────────────────────────────────────────────
  {
    id: 'merge',
    name: "Об'єднати PDF",
    description: 'Злийте кілька PDF файлів в один документ. Налаштуйте порядок сторінок.',
    category: 'files',
    categoryLabel: 'Файли',
    keywords: ["об'єднати", 'merge', 'злити', 'combine', 'pdf', 'з\'єднати'],
    accent: '#3B82F6',
    accentBg: '#EFF6FF',
    badgeBg: 'linear-gradient(135deg, #064e3b 0%, #065f46 60%, #047857 100%)',
    badgeColor: '#34D399',
  },
  {
    id: 'split',
    name: 'Розбити PDF',
    description: 'Розділіть PDF на окремі файли за сторінками або діапазонами.',
    category: 'files',
    categoryLabel: 'Файли',
    keywords: ['розбити', 'split', 'розділити', 'частини', 'сторінки', 'pdf'],
    accent: '#EF4444',
    accentBg: '#FEF2F2',
    badgeBg: 'linear-gradient(135deg, #7f1d1d 0%, #991b1b 60%, #b91c1c 100%)',
    badgeColor: '#F87171',
  },
  {
    id: 'pages',
    name: 'Вибрати сторінки',
    description: "Виберіть або виключіть конкретні сторінки перед об'єднанням.",
    category: 'files',
    categoryLabel: 'Файли',
    keywords: ['сторінки', 'pages', 'вибрати', 'видалити', 'прибрати', 'вибір'],
    accent: '#3B82F6',
    accentBg: '#EFF6FF',
    badgeBg: 'linear-gradient(135deg, #0c4a6e 0%, #075985 60%, #0369a1 100%)',
    badgeColor: '#38BDF8',
  },
  {
    id: 'renameid',
    name: 'Перейменувати / ID',
    description: 'Додайте унікальний ID до назви файлу або перейменуйте пакетно.',
    category: 'files',
    categoryLabel: 'Файли',
    keywords: ['перейменувати', 'rename', 'id', 'назва', 'ідентифікатор'],
    accent: '#0D9488',
    accentBg: '#F0FDFA',
    badgeBg: 'linear-gradient(135deg, #3b0764 0%, #4c1d95 60%, #5b21b6 100%)',
    badgeColor: '#A78BFA',
  },
  {
    id: 'autorename',
    name: 'Авто-перейменування',
    description: 'Автоматично перейменовує PDF за жирним чорним заголовком на першій сторінці.',
    category: 'files',
    categoryLabel: 'Файли',
    keywords: ['авто перейменування', 'автоперейменування', 'автоматично', 'заголовок', 'жирний', 'чорний', 'bold', 'title', 'назва', 'rename'],
    accent: '#16A34A',
    accentBg: '#F0FDF4',
    badgeBg: 'linear-gradient(135deg, #14532d 0%, #166534 60%, #15803d 100%)',
    badgeColor: '#4ADE80',
  },
  {
    id: 'attach',
    name: 'Додати файл до кожного',
    description: 'Додайте один файл (наприклад, титульну сторінку) до кожного з кількох PDF — на початок або в кінець.',
    category: 'files',
    categoryLabel: 'Файли',
    keywords: ['додати файл', 'attach', 'append', 'прикріпити', 'титульна сторінка', 'кожен файл', 'pdf'],
    accent: '#0EA5E9',
    accentBg: '#F0F9FF',
    badgeBg: 'linear-gradient(135deg, #082f49 0%, #0c4a6e 60%, #075985 100%)',
    badgeColor: '#38BDF8',
  },

  // ── Обробка ──────────────────────────────────────────────────────────────
  {
    id: 'compress',
    name: 'Стиснути PDF',
    description: 'Зменшіть розмір PDF файлу без помітної втрати якості.',
    category: 'process',
    categoryLabel: 'Обробка',
    keywords: ['стиснути', 'compress', 'зменшити', 'розмір', 'оптимізувати', 'zip'],
    accent: '#7C3AED',
    accentBg: '#F5F3FF',
    badgeBg: 'linear-gradient(135deg, #431407 0%, #7c2d12 60%, #9a3412 100%)',
    badgeColor: '#FB923C',
  },
  {
    id: 'converter',
    name: 'Конвертер',
    description: 'Конвертуйте DOCX, XLSX, PPTX, зображення та інші формати у PDF.',
    category: 'process',
    categoryLabel: 'Обробка',
    keywords: ['конвертер', 'convert', 'docx', 'word', 'excel', 'jpg', 'png', 'зображення'],
    accent: '#F97316',
    accentBg: '#FFF7ED',
    badgeBg: 'linear-gradient(135deg, #042f2e 0%, #0f4c42 60%, #115e59 100%)',
    badgeColor: '#2DD4BF',
  },
  {
    id: 'eml2pdf',
    name: 'EML → PDF',
    description: 'Конвертуйте листи електронної пошти (.eml) у PDF з текстом, заголовками та вкладеннями.',
    category: 'process',
    categoryLabel: 'Обробка',
    keywords: ['eml', 'email', 'лист', 'пошта', 'mail', 'outlook', 'конвертер', 'pdf'],
    accent: '#0EA5E9',
    accentBg: '#F0F9FF',
    badgeBg: 'linear-gradient(135deg, #082f49 0%, #0c4a6e 60%, #075985 100%)',
    badgeColor: '#38BDF8',
  },
  {
    id: 'pagenums',
    name: 'Нумерація сторінок',
    description: 'Додайте номери сторінок у будь-який кут або нижній колонтитул.',
    category: 'process',
    categoryLabel: 'Обробка',
    keywords: ['нумерація', 'page numbers', 'номери', 'сторінки', 'колонтитул'],
    accent: '#F59E0B',
    accentBg: '#FFFBEB',
    badgeBg: 'linear-gradient(135deg, #3b1500 0%, #78350f 60%, #92400e 100%)',
    badgeColor: '#FBBF24',
  },

  // ── Редагування ──────────────────────────────────────────────────────────
  {
    id: 'edit',
    name: 'Редактор PDF',
    description: 'Малюйте, виділяйте, додавайте текст та зображення прямо на PDF.',
    category: 'edit',
    categoryLabel: 'Редагування',
    keywords: ['редактор', 'edit', 'малювати', 'анотації', 'текст', 'виділення', 'підпис'],
    accent: '#EC4899',
    accentBg: '#FDF2F8',
    badgeBg: 'linear-gradient(135deg, #4a0728 0%, #831843 60%, #9d174d 100%)',
    badgeColor: '#F472B6',
  },
  {
    id: 'search',
    name: 'Пошук у PDF',
    description: 'Шукайте текст по всіх завантажених PDF файлах одночасно.',
    category: 'edit',
    categoryLabel: 'Редагування',
    keywords: ['пошук', 'search', 'знайти', 'текст', 'слово', 'фраза'],
    accent: '#4F46E5',
    accentBg: '#EEF2FF',
    badgeBg: 'linear-gradient(135deg, #1e1b4b 0%, #312e81 60%, #3730a3 100%)',
    badgeColor: '#818CF8',
  },
  {
    id: 'classify',
    name: 'Класифікація PDF',
    description: 'Авто-розпізнавання типу документа: договір, рахунок, лист, скан.',
    category: 'process',
    categoryLabel: 'Обробка',
    keywords: ['класифікація', 'розпізнавання', 'тип', 'договір', 'рахунок', 'лист', 'скан', 'сортування', 'discovery'],
    accent: '#06B6D4',
    accentBg: '#ECFEFF',
    badgeBg: 'linear-gradient(135deg, #0c4a6e 0%, #0e7490 60%, #0891b2 100%)',
    badgeColor: '#67E8F9',
  },
  {
    id: 'protect',
    name: 'Захист паролем',
    description: 'Захистіть або зніміть пароль з PDF (AES-256), Word чи Excel документа.',
    category: 'process',
    categoryLabel: 'Обробка',
    keywords: ['захист', 'пароль', 'шифрування', 'encrypt', 'password', 'lock', 'безпека', 'aes', 'unlock', 'зняти пароль', 'word', 'docx', 'excel', 'xlsx'],
    accent: '#F59E0B',
    accentBg: '#FFFBEB',
    badgeBg: 'linear-gradient(135deg, #451a03 0%, #78350f 60%, #92400e 100%)',
    badgeColor: '#FCD34D',
  },
  {
    id: 'enhance',
    name: 'Покращення PDF',
    description: 'Зменшення шуму, підвищення роздільності та OCR для відсканованих документів.',
    category: 'process',
    categoryLabel: 'Обробка',
    keywords: ['покращення', 'enhance', 'якість', 'шум', 'ocr', 'розпізнавання', 'upscale', 'скан'],
    accent: '#7C3AED',
    accentBg: '#F5F3FF',
    badgeBg: 'linear-gradient(135deg, #2e1065 0%, #4c1d95 60%, #5b21b6 100%)',
    badgeColor: '#C4B5FD',
  },
]

export const TOOLS = ALL_TOOLS

export const CATEGORIES = [
  { id: 'files',   label: 'Файли',       icon: 'files'   },
  { id: 'process', label: 'Обробка',     icon: 'process' },
  { id: 'edit',    label: 'Редагування', icon: 'edit'    },
]

// ─── Recent tools — localStorage helper ──────────────────────────────────────
const RECENT_KEY = 'pdfcraft-recent-tools'
const MAX_RECENT = 4

export function getRecentTools() {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    if (!raw) return []
    const ids = JSON.parse(raw)
    return ids.map(id => TOOLS.find(t => t.id === id)).filter(Boolean)
  } catch {
    return []
  }
}

export function trackToolUsage(toolId) {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    let ids = raw ? JSON.parse(raw) : []
    ids = [toolId, ...ids.filter(id => id !== toolId)].slice(0, MAX_RECENT)
    localStorage.setItem(RECENT_KEY, JSON.stringify(ids))
  } catch {
    // ignore
  }
}
