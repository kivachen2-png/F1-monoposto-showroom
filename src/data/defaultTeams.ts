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

export const DEFAULT_CAR_SPEED = 7;
export const DEFAULT_DRIVER_SKILL = 7;

/**
 * Safely clamps any numeric 0..10 rating (0.5 step) while falling back cleanly for legacy IndexedDB records.
 * Preserves explicit 0 values (`0 ?? 7` stays `0`).
 */
export function clampRating0To10(
  value: unknown,
  fallback: number = DEFAULT_CAR_SPEED
): number {
  const num =
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const clamped = Math.max(0, Math.min(10, num));
  return Math.round(clamped * 2) / 2;
}

export interface TeamConfig extends TeamVisualPalette {
  id: string;
  code: string;
  index: number;
  name: string;
  backdropText: string;
  countryCode: string;
  logoDataUrl: string | null;
  carSpeed: number; // 0..10 (0.5 step) chassis & power unit hardware speed rating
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
    carSpeed: 9.0,
    drivers: [
      { id: 'mcl-norris', name: 'Lando Norris', shortCode: 'NOR', number: '4', countryCode: 'GBR', driverSkill: 9.0 },
      { id: 'mcl-piastri', name: 'Oscar Piastri', shortCode: 'PIA', number: '81', countryCode: 'AUS', driverSkill: 8.0 },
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
    countryCode: 'GER',
    logoDataUrl: null,
    carSpeed: 10.0,
    drivers: [
      { id: 'mer-russell', name: 'George Russell', shortCode: 'RUS', number: '63', countryCode: 'GBR', driverSkill: 8.0 },
      { id: 'mer-antonelli', name: 'Kimi Antonelli', shortCode: 'ANT', number: '12', countryCode: 'ITA', driverSkill: 8.5 },
    ],
    accentHex: '#444444',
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
    carSpeed: 7.5,
    drivers: [
      { id: 'rbr-verstappen', name: 'Max Verstappen', shortCode: 'VER', number: '3', countryCode: 'NED', driverSkill: 10.0 },
      { id: 'rbr-hadjar', name: 'Isack Hadjar', shortCode: 'HAD', number: '6', countryCode: 'FRA', driverSkill: 6.5 },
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
    carSpeed: 8.0,
    drivers: [
      { id: 'fer-leclerc', name: 'Charles Leclerc', shortCode: 'LEC', number: '16', countryCode: 'MON', driverSkill: 9.0 },
      { id: 'fer-hamilton', name: 'Lewis Hamilton', shortCode: 'HAM', number: '44', countryCode: 'GBR', driverSkill: 9.0 },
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
    carSpeed: 7.0,
    drivers: [
      {
        id: 'toy-tsunoda',
        name: 'Yuki Tsunoda',
        shortCode: 'TSU',
        number: '22',
        countryCode: 'JPN',
        driverSkill: 4.0,
      },
      {
        id: 'toy-hirakawa',
        name: 'Ryo Hirakawa',
        shortCode: 'HIR',
        number: '8',
        countryCode: 'JPN',
        driverSkill: 3.5,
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
    countryCode: 'GER',
    logoDataUrl: null,
    carSpeed: 8.0,
    drivers: [
      {
        id: 'bmw-bearman',
        name: 'Oliver Bearman',
        shortCode: 'BEA',
        number: '87',
        countryCode: 'GBR',
        driverSkill: 5.0,
      },
      {
        id: 'bmw-marciello',
        name: 'Raffaele Marciello',
        shortCode: 'MAR',
        number: '15',
        countryCode: 'CHE',
        driverSkill: 2.0,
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
    carSpeed: 1.5,
    drivers: [
      { id: 'ast-alonso', name: 'Fernando Alonso', shortCode: 'ALO', number: '14', countryCode: 'ESP', driverSkill: 7.5 },
      { id: 'ast-stroll', name: 'Lance Stroll', shortCode: 'STR', number: '18', countryCode: 'CAN', driverSkill: 4.5 },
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
    countryCode: 'GER',
    logoDataUrl: null,
    carSpeed: 6.5,
    drivers: [
      {
        id: 'por-sainz',
        name: 'Carlos Sainz',
        shortCode: 'SAI',
        number: '55',
        countryCode: 'ESP',
        driverSkill: 8.5,
      },
      {
        id: 'por-heinrich',
        name: 'Laurin Heinrich',
        shortCode: 'HEI',
        number: '5',
        countryCode: 'DEU',
        driverSkill: 2.0,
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
    countryCode: 'GER',
    logoDataUrl: null,
    carSpeed: 6.5,
    drivers: [
      { id: 'aud-hulkenberg', name: 'Nico Hulkenberg', shortCode: 'HUL', number: '27', countryCode: 'DEU', driverSkill: 6.0 },
      { id: 'aud-bortoleto', name: 'Gabriel Bortoleto', shortCode: 'BOR', number: '5', countryCode: 'BRA', driverSkill: 6.0 },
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
    carSpeed: 5.0,
    drivers: [
      { id: 'alp-gasly', name: 'Pierre Gasly', shortCode: 'GAS', number: '10', countryCode: 'FRA', driverSkill: 6.0 },
      { id: 'alp-colapinto', name: 'Franco Colapinto', shortCode: 'COL', number: '43', countryCode: 'ARG', driverSkill: 3.5 },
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
    carSpeed: 6.5,
    drivers: [
      {
        id: 'lam-liang',
        name: 'Jiatong Liang',
        shortCode: 'LIA',
        number: '77',
        countryCode: 'CHN',
        driverSkill: 2.0,
      },
      {
        id: 'lam-lawson',
        name: 'Liam Lawson',
        shortCode: 'LAW',
        number: '30',
        countryCode: 'NZL',
        driverSkill: 4.0,
      },
    ],
    accentHex: '#FFF76B',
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
    carSpeed: 5.5,
    drivers: [
      {
        id: 'lot-zhou',
        name: 'Guanyu Zhou',
        shortCode: 'ZHO',
        number: '24',
        countryCode: 'CHN',
        driverSkill: 7.5,
      },
      {
        id: 'lot-ye',
        name: 'Yifei Ye',
        shortCode: 'YEY',
        number: '83',
        countryCode: 'CHN',
        driverSkill: 2.0,
      },
    ],
    accentHex: '#FECB3E',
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

export const DEFAULT_BUILTIN_LIVERY_DRIVERS: Record<string, string | null> = {
  '/src/assets/liveries/mclaren/IMG_3860.JPG': 'mcl-norris',
  '/src/assets/liveries/mclaren/IMG_3861.JPG': 'mcl-piastri',
  '/src/assets/liveries/mclaren/IMG_3867.JPG': 'mcl-norris',
  '/src/assets/liveries/mclaren/IMG_3868.JPG': 'mcl-piastri',
  '/src/assets/liveries/mclaren/IMG_3939.PNG': 'mcl-norris',
  '/src/assets/liveries/mclaren/IMG_3940.PNG': 'mcl-piastri',
  '/src/assets/liveries/mclaren/IMG_3941.PNG': 'mcl-norris',
  '/src/assets/liveries/mclaren/IMG_3942.PNG': 'mcl-piastri',
  '/src/assets/liveries/mclaren/IMG_3947.PNG': null,
  '/src/assets/liveries/mclaren/IMG_3948.PNG': null,
  '/src/assets/liveries/mclaren/IMG_3974.JPG': null,
  '/src/assets/liveries/mercedes/IMG_3866.JPG': 'mer-russell',
  '/src/assets/liveries/mercedes/IMG_3869.JPG': 'mer-antonelli',
  '/src/assets/liveries/mercedes/IMG_3929.jpg': 'mer-antonelli',
  '/src/assets/liveries/mercedes/IMG_3976.JPG': 'mer-russell',
  '/src/assets/liveries/mercedes/IMG_4031.JPG': 'mer-antonelli',
  '/src/assets/liveries/redbull/IMG_3864 2.JPG': 'rbr-verstappen',
  '/src/assets/liveries/redbull/IMG_3931.JPG': 'rbr-verstappen',
  '/src/assets/liveries/redbull/IMG_3964.PNG': 'rbr-verstappen',
  '/src/assets/liveries/redbull/IMG_4030.JPG': 'rbr-hadjar',
  '/src/assets/liveries/redbull/IMG_4032.JPG': 'rbr-verstappen',
  '/src/assets/liveries/redbull/IMG_4100.JPG': 'rbr-verstappen',
  '/src/assets/liveries/redbull/IMG_4101.JPG': 'rbr-hadjar',
  '/src/assets/liveries/redbull/IMG_5748.JPG': 'rbr-hadjar',
  '/src/assets/liveries/ferrari/IMG_3848.JPG': 'fer-leclerc',
  '/src/assets/liveries/ferrari/IMG_3849.JPG': 'fer-hamilton',
  '/src/assets/liveries/ferrari/IMG_3949.PNG': 'fer-hamilton',
  '/src/assets/liveries/ferrari/IMG_3950.PNG': 'fer-leclerc',
  '/src/assets/liveries/ferrari/IMG_3970.PNG': 'fer-leclerc',
  '/src/assets/liveries/ferrari/IMG_3975.JPG': 'fer-hamilton',
  '/src/assets/liveries/ferrari/IMG_4029.JPG': 'fer-leclerc',
  '/src/assets/liveries/toyota/IMG_8165.JPG': 'toy-tsunoda',
  '/src/assets/liveries/toyota/IMG_8171.JPG': 'toy-hirakawa',
  '/src/assets/liveries/toyota/IMG_8781.JPG': 'toy-tsunoda',
  '/src/assets/liveries/toyota/IMG_8782.JPG': 'toy-hirakawa',
  '/src/assets/liveries/bmw/IMG_8182.JPG': 'bmw-bearman',
  '/src/assets/liveries/bmw/IMG_8183.JPG': 'bmw-marciello',
  '/src/assets/liveries/bmw/IMG_8785.JPG': 'bmw-bearman',
  '/src/assets/liveries/bmw/IMG_8786.JPG': 'bmw-marciello',
  '/src/assets/liveries/astonmartin/IMG_3856.JPG': 'ast-alonso',
  '/src/assets/liveries/astonmartin/IMG_3857.JPG': 'ast-stroll',
  '/src/assets/liveries/astonmartin/IMG_3979.JPG': 'ast-stroll',
  '/src/assets/liveries/astonmartin/IMG_4037.JPG': 'ast-alonso',
  '/src/assets/liveries/astonmartin/IMG_4038.JPG': 'ast-stroll',
  '/src/assets/liveries/porsche/IMG_8214.JPG': 'por-sainz',
  '/src/assets/liveries/porsche/IMG_8216.JPG': 'por-heinrich',
  '/src/assets/liveries/porsche/IMG_8789.PNG': 'por-sainz',
  '/src/assets/liveries/porsche/IMG_8791.JPG': 'por-heinrich',
  '/src/assets/liveries/audi/IMG_3854.JPG': 'aud-hulkenberg',
  '/src/assets/liveries/audi/IMG_3855.JPG': 'aud-bortoleto',
  '/src/assets/liveries/audi/IMG_3978.JPG': 'aud-bortoleto',
  '/src/assets/liveries/audi/IMG_4035.JPG': 'aud-bortoleto',
  '/src/assets/liveries/audi/IMG_4036.JPG': 'aud-hulkenberg',
  '/src/assets/liveries/audi/IMG_8792.JPG': 'aud-hulkenberg',
  '/src/assets/liveries/audi/IMG_8793.JPG': 'aud-bortoleto',
  '/src/assets/liveries/alpine/IMG_3850.JPG': 'alp-colapinto',
  '/src/assets/liveries/alpine/IMG_3851.JPG': 'alp-gasly',
  '/src/assets/liveries/alpine/IMG_3963.PNG': 'alp-colapinto',
  '/src/assets/liveries/alpine/IMG_3965.PNG': 'alp-gasly',
  '/src/assets/liveries/alpine/IMG_3966.PNG': 'alp-gasly',
  '/src/assets/liveries/alpine/IMG_3967.PNG': 'alp-colapinto',
  '/src/assets/liveries/lamborghini/IMG_8222.JPG': 'lam-liang',
  '/src/assets/liveries/lamborghini/IMG_8223.JPG': 'lam-lawson',
  '/src/assets/liveries/lamborghini/IMG_8775.JPG': 'lam-liang',
  '/src/assets/liveries/lamborghini/IMG_8776.JPG': 'lam-liang',
  '/src/assets/liveries/lamborghini/IMG_8795.JPG': 'lam-liang',
  '/src/assets/liveries/lamborghini/IMG_8796.JPG': 'lam-lawson',
  '/src/assets/liveries/lotus/IMG_8172.JPG': 'lot-zhou',
  '/src/assets/liveries/lotus/IMG_8173.JPG': 'lot-ye',
  '/src/assets/liveries/lotus/IMG_8237.JPG': 'lot-zhou',
  '/src/assets/liveries/lotus/IMG_8238.JPG': 'lot-ye',
  '/src/assets/liveries/lotus/IMG_8777.JPG': 'lot-zhou',
  '/src/assets/liveries/lotus/IMG_8778.JPG': 'lot-ye',
  '/src/assets/liveries/lotus/IMG_8783.JPG': 'lot-zhou',
  '/src/assets/liveries/lotus/IMG_8784.JPG': 'lot-ye',
};

const BUILTIN_TEAM_SPEED_MAP = new Map<string, number>(
  DEFAULT_TEAMS.map((t) => [t.id, t.carSpeed])
);

const BUILTIN_DRIVER_SKILL_MAP = new Map<string, number>(
  DEFAULT_TEAMS.flatMap((t) => t.drivers.map((d) => [d.id, d.driverSkill]))
);

export function getBuiltinTeamDefaultSpeed(teamId?: string): number {
  if (!teamId) return DEFAULT_CAR_SPEED;
  return BUILTIN_TEAM_SPEED_MAP.get(teamId) ?? DEFAULT_CAR_SPEED;
}

export function getBuiltinDriverDefaultSkill(driverId?: string): number {
  if (!driverId) return DEFAULT_DRIVER_SKILL;
  return BUILTIN_DRIVER_SKILL_MAP.get(driverId) ?? DEFAULT_DRIVER_SKILL;
}

export function cloneDefaultTeams(): TeamConfig[] {
  return DEFAULT_TEAMS.map((t, idx) => ({
    ...t,
    index: idx,
    carSpeed: clampRating0To10(t.carSpeed, DEFAULT_CAR_SPEED),
    drivers: t.drivers.map((d) => ({
      ...d,
      driverSkill: clampRating0To10(d.driverSkill, DEFAULT_DRIVER_SKILL),
    })),
  }));
}
