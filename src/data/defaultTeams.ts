import { DriverProfile, MAX_TEAMS } from '../types';

export { MAX_TEAMS };

export interface TeamVisualPalette {
  accentHex: string;
  secondaryHex: string;
  bgTop: string;
  bgBottom: string;
  keyColor: string;
  keyIntensity: number;
  rimColor: string;
  rimIntensity: number;
  fillColor: string;
  fillIntensity: number;
  floorTint: string;
}

export interface TeamConfig extends TeamVisualPalette {
  id: string;
  code: string;
  index: number;
  name: string;
  backdropText: string;
  countryCode: string;
  logoDataUrl: string | null;
  drivers: DriverProfile[];
}

export interface CountryOption {
  code: string;
  flag: string;
  label: string;
}

export const COUNTRY_OPTIONS: CountryOption[] = [
  { code: 'GBR', flag: '🇬🇧', label: '英国 GBR' },
  { code: 'CHN', flag: '🇨🇳', label: '中国 CHN' },
  { code: 'ITA', flag: '🇮🇹', label: '意大利 ITA' },
  { code: 'DEU', flag: '🇩🇪', label: '德国 DEU' },
  { code: 'GER', flag: '🇩🇪', label: '德国 GER' },
  { code: 'AUT', flag: '🇦🇹', label: '奥地利 AUT' },
  { code: 'FRA', flag: '🇫🇷', label: '法国 FRA' },
  { code: 'CHE', flag: '🇨🇭', label: '瑞士 CHE' },
  { code: 'ESP', flag: '🇪🇸', label: '西班牙 ESP' },
  { code: 'JPN', flag: '🇯🇵', label: '日本 JPN' },
  { code: 'NZL', flag: '🇳🇿', label: '新西兰 NZL' },
  { code: 'AUS', flag: '🇦🇺', label: '澳大利亚 AUS' },
  { code: 'NED', flag: '🇳🇱', label: '荷兰 NED' },
  { code: 'MON', flag: '🇲🇨', label: '摩纳哥 MON' },
  { code: 'USA', flag: '🇺🇸', label: '美国 USA' },
  { code: 'CAN', flag: '🇨🇦', label: '加拿大 CAN' },
  { code: 'BRA', flag: '🇧🇷', label: '巴西 BRA' },
  { code: 'MEX', flag: '🇲🇽', label: '墨西哥 MEX' },
  { code: 'THA', flag: '🇹🇭', label: '泰国 THA' },
  { code: 'FIN', flag: '🇫🇮', label: '芬兰 FIN' },
  { code: 'ARG', flag: '🇦🇷', label: '阿根廷 ARG' },
];

export function getCountryFlag(countryCode?: string): string {
  if (!countryCode) return '🏁';
  const normalized = countryCode.trim().toUpperCase();
  const found = COUNTRY_OPTIONS.find((c) => c.code === normalized);
  return found ? found.flag : '🏁';
}

export function formatCountryShort(countryCode?: string): string {
  if (!countryCode || !countryCode.trim()) return 'FIA';
  const code = countryCode.trim().toUpperCase();
  const found = COUNTRY_OPTIONS.find((c) => c.code === code);
  return found ? `${found.flag} ${found.code}` : code;
}

/**
 * Derives a valid 3-letter uppercase FIA driver shortCode, gracefully falling back
 * to English/Pinyin surname or first 3 letters for legacy IndexedDB records without shortCode.
 */
export function deriveDriverShortCode(
  name?: string,
  existingShortCode?: string
): string {
  if (existingShortCode && existingShortCode.trim()) {
    const cleaned = existingShortCode
      .replace(/[^A-Za-z0-9]/g, '')
      .toUpperCase()
      .slice(0, 3);
    if (cleaned.length > 0) return cleaned;
  }
  const raw = (name ?? '').trim();
  const latinWords = raw.match(/[A-Za-z]+/g) ?? [];
  if (latinWords.length >= 2) {
    const last = latinWords[latinWords.length - 1];
    if (last.length >= 3) return last.slice(0, 3).toUpperCase();
    return latinWords.join('').slice(0, 3).toUpperCase();
  }
  if (latinWords.length === 1) {
    return latinWords[0].slice(0, 3).toUpperCase();
  }
  return 'DRV';
}

/**
 * Strips any legacy "中文 / " prefix so driver names always display in pure English.
 */
export function toPureEnglishDriverName(rawName?: string): string {
  const trimmed = (rawName ?? '').trim();
  if (!trimmed) return 'Driver';
  if (trimmed.includes('/')) {
    const afterSlash = trimmed.split('/').pop()?.trim();
    if (afterSlash) return afterSlash;
  }
  return trimmed;
}

/**
 * Formats a concise F1 broadcast driver label, e.g. "#24 · ZHO Guanyu Zhou".
 */
export function formatDriverTag(driver: DriverProfile): string {
  const cleanName = toPureEnglishDriverName(driver.name);
  const code = deriveDriverShortCode(cleanName, driver.shortCode);
  return `#${driver.number} · ${code} ${cleanName}`;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 0,
      g: parseInt(clean[1] + clean[1], 16) || 0,
      b: parseInt(clean[2] + clean[2], 16) || 0,
    };
  }
  const num = parseInt(clean.padEnd(6, '0').slice(0, 6), 16);
  if (Number.isNaN(num)) return { r: 0, g: 210, b: 190 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[clampByte(r), clampByte(g), clampByte(b)]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

/**
 * Automatically derives cohesive showroom lighting, dark obsidian background gradient,
 * and floor tint from any user-selected team theme color (accentHex).
 */
export function deriveTeamPaletteFromAccent(accentHex: string): TeamVisualPalette {
  const { r, g, b } = hexToRgb(accentHex);
  const normHex = rgbToHex(r, g, b);
  return {
    accentHex: normHex,
    secondaryHex: rgbToHex(r * 0.45 + 120, g * 0.45 + 130, b * 0.45 + 145),
    bgTop: rgbToHex(4 + r * 0.11, 5 + g * 0.11, 8 + b * 0.11),
    bgBottom: rgbToHex(2 + r * 0.02, 3 + g * 0.02, 5 + b * 0.025),
    keyColor: rgbToHex(242 + r * 0.05, 245 + g * 0.04, 250 + b * 0.02),
    keyIntensity: 2.95,
    rimColor: normHex,
    rimIntensity: 2.75,
    fillColor: rgbToHex(90 + r * 0.45, 102 + g * 0.45, 118 + b * 0.45),
    fillIntensity: 1.15,
    floorTint: rgbToHex(12 + r * 0.05, 14 + g * 0.05, 19 + b * 0.05),
  };
}

/**
 * Standalone built-in default F1 teams & driver lineups configuration.
 * Can be freely updated or extended (up to MAX_TEAMS = 20) to swap/append active grid teams.
 */
export const DEFAULT_TEAMS: TeamConfig[] = [
  {
    id: 'mclaren',
    code: 'MCL',
    index: 0,
    name: 'McLaren F1 Team',
    backdropText: 'MCLAREN',
    countryCode: 'GBR',
    logoDataUrl: null,
    drivers: [
      { id: 'mcl-norris', name: 'Lando Norris', shortCode: 'NOR', number: '4', countryCode: 'GBR' },
      { id: 'mcl-piastri', name: 'Oscar Piastri', shortCode: 'PIA', number: '81', countryCode: 'AUS' },
    ],
    accentHex: '#FF8000',
    secondaryHex: '#475569',
    bgTop: '#1e1309',
    bgBottom: '#060506',
    keyColor: '#fff5eb',
    keyIntensity: 3.0,
    rimColor: '#FF8000',
    rimIntensity: 2.8,
    fillColor: '#64748b',
    fillIntensity: 1.0,
    floorTint: '#161414',
  },
  {
    id: 'mercedes',
    code: 'MER',
    index: 1,
    name: 'Mercedes-AMG Petronas',
    backdropText: 'MERCEDES',
    countryCode: 'DEU',
    logoDataUrl: null,
    drivers: [
      { id: 'mer-russell', name: 'George Russell', shortCode: 'RUS', number: '63', countryCode: 'GBR' },
      { id: 'mer-antonelli', name: 'Kimi Antonelli', shortCode: 'ANT', number: '12', countryCode: 'ITA' },
    ],
    accentHex: '#00D2BE',
    secondaryHex: '#E2E8F0',
    bgTop: '#081818',
    bgBottom: '#020406',
    keyColor: '#f5f9ff',
    keyIntensity: 2.9,
    rimColor: '#00D2BE',
    rimIntensity: 2.6,
    fillColor: '#cbd5e1',
    fillIntensity: 1.15,
    floorTint: '#10161c',
  },
  {
    id: 'redbull',
    code: 'RBR',
    index: 2,
    name: 'Oracle Red Bull Racing',
    backdropText: 'RED BULL',
    countryCode: 'AUT',
    logoDataUrl: null,
    drivers: [
      { id: 'rbr-verstappen', name: 'Max Verstappen', shortCode: 'VER', number: '1', countryCode: 'NED' },
      { id: 'rbr-hadjar', name: 'Isack Hadjar', shortCode: 'HAD', number: '6', countryCode: 'FRA' },
    ],
    accentHex: '#1E41FF',
    secondaryHex: '#DC0000',
    bgTop: '#091028',
    bgBottom: '#03040a',
    keyColor: '#eef2ff',
    keyIntensity: 2.9,
    rimColor: '#1E41FF',
    rimIntensity: 2.9,
    fillColor: '#DC0000',
    fillIntensity: 1.35,
    floorTint: '#0e111e',
  },
  {
    id: 'ferrari',
    code: 'FER',
    index: 3,
    name: 'Scuderia Ferrari',
    backdropText: 'FERRARI',
    countryCode: 'ITA',
    logoDataUrl: null,
    drivers: [
      { id: 'fer-leclerc', name: 'Charles Leclerc', shortCode: 'LEC', number: '16', countryCode: 'MON' },
      { id: 'fer-hamilton', name: 'Lewis Hamilton', shortCode: 'HAM', number: '44', countryCode: 'GBR' },
    ],
    accentHex: '#E8002D',
    secondaryHex: '#FF4D4D',
    bgTop: '#21070c',
    bgBottom: '#060203',
    keyColor: '#fff4f4',
    keyIntensity: 3.0,
    rimColor: '#E8002D',
    rimIntensity: 2.9,
    fillColor: '#ff6b6b',
    fillIntensity: 1.0,
    floorTint: '#180d10',
  },
  {
    id: 'toyota',
    code: 'TOY',
    index: 4,
    name: 'Toyota Gazoo Racing',
    backdropText: 'TOYOTA',
    countryCode: 'JPN',
    logoDataUrl: null,
    drivers: [
      {
        id: 'toy-tsunoda',
        name: 'Yuki Tsunoda',
        shortCode: 'TSU',
        number: '22',
        countryCode: 'JPN',
      },
      {
        id: 'toy-hirakawa',
        name: 'Ryo Hirakawa',
        shortCode: 'HIR',
        number: '8',
        countryCode: 'JPN',
      },
    ],
    accentHex: '#EB0A1E',
    secondaryHex: '#334155',
    bgTop: '#16090b',
    bgBottom: '#030304',
    keyColor: '#f8fafc',
    keyIntensity: 2.8,
    rimColor: '#EB0A1E',
    rimIntensity: 2.7,
    fillColor: '#64748b',
    fillIntensity: 0.9,
    floorTint: '#111013',
  },
  {
    id: 'bmw',
    code: 'BMW',
    index: 5,
    name: 'BMW Motorsport',
    backdropText: 'BMW',
    countryCode: 'DEU',
    logoDataUrl: null,
    drivers: [
      {
        id: 'bmw-bearman',
        name: 'Oliver Bearman',
        shortCode: 'BEA',
        number: '87',
        countryCode: 'GBR',
      },
      {
        id: 'bmw-marciello',
        name: 'Raffaele Marciello',
        shortCode: 'MAR',
        number: '15',
        countryCode: 'CHE',
      },
    ],
    accentHex: '#1C69D4',
    secondaryHex: '#E60012',
    bgTop: '#081529',
    bgBottom: '#02050a',
    keyColor: '#f0f7ff',
    keyIntensity: 3.0,
    rimColor: '#1C69D4',
    rimIntensity: 2.8,
    fillColor: '#E60012',
    fillIntensity: 1.25,
    floorTint: '#0f141e',
  },
  {
    id: 'astonmartin',
    code: 'AST',
    index: 6,
    name: 'Aston Martin Aramco',
    backdropText: 'ASTON MARTIN',
    countryCode: 'GBR',
    logoDataUrl: null,
    drivers: [
      { id: 'ast-alonso', name: 'Fernando Alonso', shortCode: 'ALO', number: '14', countryCode: 'ESP' },
      { id: 'ast-stroll', name: 'Lance Stroll', shortCode: 'STR', number: '18', countryCode: 'CAN' },
    ],
    accentHex: '#006F62',
    secondaryHex: '#CEDC00',
    bgTop: '#061a17',
    bgBottom: '#020605',
    keyColor: '#f4fff9',
    keyIntensity: 2.9,
    rimColor: '#00A88F',
    rimIntensity: 2.7,
    fillColor: '#CEDC00',
    fillIntensity: 1.15,
    floorTint: '#0d1715',
  },
  {
    id: 'porsche',
    code: 'POR',
    index: 7,
    name: 'Porsche Motorsport',
    backdropText: 'PORSCHE',
    countryCode: 'DEU',
    logoDataUrl: null,
    drivers: [
      {
        id: 'por-sainz',
        name: 'Carlos Sainz',
        shortCode: 'SAI',
        number: '55',
        countryCode: 'ESP',
      },
      {
        id: 'por-heinrich',
        name: 'Laurin Heinrich',
        shortCode: 'HEI',
        number: '5',
        countryCode: 'DEU',
      },
    ],
    accentHex: '#0090FF',
    secondaryHex: '#BAE6FD',
    bgTop: '#071728',
    bgBottom: '#02050a',
    keyColor: '#f0f9ff',
    keyIntensity: 3.0,
    rimColor: '#0090FF',
    rimIntensity: 2.8,
    fillColor: '#7dd3fc',
    fillIntensity: 1.1,
    floorTint: '#0e1520',
  },
  {
    id: 'audi',
    code: 'AUD',
    index: 8,
    name: 'Audi F1 Team',
    backdropText: 'AUDI',
    countryCode: 'DEU',
    logoDataUrl: null,
    drivers: [
      { id: 'aud-hulkenberg', name: 'Nico Hulkenberg', shortCode: 'HUL', number: '27', countryCode: 'DEU' },
      { id: 'aud-bortoleto', name: 'Gabriel Bortoleto', shortCode: 'BOR', number: '5', countryCode: 'BRA' },
    ],
    accentHex: '#F50537',
    secondaryHex: '#CBD5E1',
    bgTop: '#191418',
    bgBottom: '#040406',
    keyColor: '#f8fafc',
    keyIntensity: 3.1,
    rimColor: '#F50537',
    rimIntensity: 2.7,
    fillColor: '#CBD5E1',
    fillIntensity: 1.25,
    floorTint: '#16161a',
  },
  {
    id: 'alpine',
    code: 'ALP',
    index: 9,
    name: 'BWT Alpine F1 Team',
    backdropText: 'ALPINE',
    countryCode: 'FRA',
    logoDataUrl: null,
    drivers: [
      { id: 'alp-gasly', name: 'Pierre Gasly', shortCode: 'GAS', number: '10', countryCode: 'FRA' },
      { id: 'alp-doohan', name: 'Jack Doohan', shortCode: 'DOO', number: '7', countryCode: 'AUS' },
    ],
    accentHex: '#0093CC',
    secondaryHex: '#FF87BC',
    bgTop: '#081724',
    bgBottom: '#04040a',
    keyColor: '#f4faff',
    keyIntensity: 2.9,
    rimColor: '#0093CC',
    rimIntensity: 2.7,
    fillColor: '#FF87BC',
    fillIntensity: 1.3,
    floorTint: '#10141d',
  },
  {
    id: 'lamborghini',
    code: 'LAM',
    index: 10,
    name: 'Lamborghini Squadra Corse',
    backdropText: 'LAMBORGHINI',
    countryCode: 'ITA',
    logoDataUrl: null,
    drivers: [
      {
        id: 'lam-liang',
        name: 'Jiatong Liang',
        shortCode: 'LIA',
        number: '77',
        countryCode: 'CHN',
      },
      {
        id: 'lam-lawson',
        name: 'Liam Lawson',
        shortCode: 'LAW',
        number: '30',
        countryCode: 'NZL',
      },
    ],
    accentHex: '#FACC15',
    secondaryHex: '#65A30D',
    bgTop: '#1b1807',
    bgBottom: '#050503',
    keyColor: '#fefce8',
    keyIntensity: 3.0,
    rimColor: '#FACC15',
    rimIntensity: 2.7,
    fillColor: '#65A30D',
    fillIntensity: 1.2,
    floorTint: '#16160e',
  },
  {
    id: 'lotus',
    code: 'LOT',
    index: 11,
    name: 'Lotus F1 Team',
    backdropText: 'LOTUS',
    countryCode: 'GBR',
    logoDataUrl: null,
    drivers: [
      {
        id: 'lot-zhou',
        name: 'Guanyu Zhou',
        shortCode: 'ZHO',
        number: '24',
        countryCode: 'CHN',
      },
      {
        id: 'lot-ye',
        name: 'Yifei Ye',
        shortCode: 'YEY',
        number: '83',
        countryCode: 'CHN',
      },
    ],
    accentHex: '#D4AF37',
    secondaryHex: '#1F242C',
    bgTop: '#161209',
    bgBottom: '#030304',
    keyColor: '#fffbeb',
    keyIntensity: 2.9,
    rimColor: '#D4AF37',
    rimIntensity: 2.8,
    fillColor: '#8a7332',
    fillIntensity: 0.95,
    floorTint: '#12100c',
  },
];

export function cloneDefaultTeams(): TeamConfig[] {
  return DEFAULT_TEAMS.map((t, idx) => ({
    ...t,
    index: idx,
    drivers: t.drivers.map((d) => ({ ...d })),
  }));
}
