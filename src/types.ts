export type PaintFinish = 'gloss' | 'matte' | 'metallic';

export type LightingPreset = 'obsidian' | 'studio' | 'cyber' | 'sunset';

export type AppMode = 'carousel' | 'detail';

export type TireCompound = 'soft' | 'medium' | 'hard' | 'inter' | 'wet';

export interface TireCompoundConfig {
  id: TireCompound;
  code: string;
  label: string;
  color: string;
  brandText: string;
}

export const TIRE_COMPOUNDS: Record<TireCompound, TireCompoundConfig> = {
  soft: {
    id: 'soft',
    code: 'S',
    label: 'Soft 红胎',
    color: '#e52521',
    brandText: 'P ZERO',
  },
  medium: {
    id: 'medium',
    code: 'M',
    label: 'Medium 黄胎',
    color: '#f5c518',
    brandText: 'P ZERO',
  },
  hard: {
    id: 'hard',
    code: 'H',
    label: 'Hard 白胎',
    color: '#f1f5f9',
    brandText: 'P ZERO',
  },
  inter: {
    id: 'inter',
    code: 'I',
    label: 'Inter 绿胎',
    color: '#22c55e',
    brandText: 'CINTURATO',
  },
  wet: {
    id: 'wet',
    code: 'W',
    label: 'Wet 蓝胎',
    color: '#0ea5e9',
    brandText: 'CINTURATO',
  },
};

export type LaunchPhase =
  | 'idle'
  | 'ready'
  | 'counting'
  | 'go'
  | 'finished'
  | 'jump_start';

export type TrackCameraMode = 'chase' | 'tcam';

export interface TrackCarPose {
  x: number;
  z: number;
  heading: number;
  bodyRoll: number;
  steerAngleDeg: number;
  wallRubFlash: number; // 0..1 brief opacity pulse when grazing the outer run-off barrier
  impactShake: number;  // 0..1 brief ~0.1s camera micro-shake on car-to-car contact
}

export interface CollisionSparkBurst {
  x: number;
  y: number;
  z: number;
  dirX: number;
  dirZ: number;
  intensity: number;
}

export type TrackId = 'practice1' | 'shanghai';

export type TrackStartPhase = 'countdown' | 'go' | 'jump_start';

export type TrackGearMode = 'D' | 'R';
export type TrackSessionMode = 'practice' | 'race';
export type TrackControlMode = 'keyboard' | 'gamepad' | 'tilt';
export type RaceLapTarget = 1 | 3 | 5;
export type RaceGridSize = 12 | 24;

export interface AiCarState {
  id: string;
  teamId: string;
  code: string;
  accentHex: string;
  driverId: string | null;
  liveryKey: string | null;
  liveryUrl: string | null;
  gridSlot: number; // 0..23 (P1..P24)
  x: number;
  z: number;
  heading: number;
  speed: number;
  sampleIdx: number;
  lapCount: number;
  totalProgress: number;
  lateralOffset: number;
  targetLane: number;
  carSpeed: number; // 0..10 team hardware speed & aero grip rating
  driverSkill: number; // 0..10 active driver braking, cornering & wheel-to-wheel aggression
  driverShortCode: string;
  overtakeHoldUntil: number;
  paceJitter: number;
  basePace: number;
  cornerSkill: number;
  launchDelayMs: number;
  finished: boolean;
  finishTimeMs: number | null;
}

export interface RaceStandingEntry {
  id: string;
  position: number;
  teamId: string;
  code: string;
  shortCode: string; // 3-letter FIA driver code (e.g. VER, NOR, ZHO)
  accentHex: string;
  isPlayer: boolean;
  x: number;
  z: number;
  heading: number;
  finished: boolean;
  finishTimeMs: number | null;
}

export interface TrackRunHudState {
  active: boolean;
  trackId: TrackId;
  sessionMode: TrackSessionMode;
  raceTotalLaps: RaceLapTarget;
  raceGridSize: RaceGridSize;
  camMode: TrackCameraMode;
  gearMode: TrackGearMode;
  startPhase: TrackStartPhase;
  startLightsLit: number; // 0..5 physical red lights on 3D gantry
  reactionMs: number | null;
  isOffTrack: boolean;
  inSlipstream: boolean;
  lapCount: number;
  currentLapMs: number;
  bestLapMs: number | null;
  carX: number;
  carZ: number;
  carHeading: number;
  playerGridSlot: number;
  playerDriverShortCode: string;
  standings: RaceStandingEntry[];
  raceFinished: boolean;
  raceFinishPosition: number | null;
  raceTotalTimeMs: number | null;
}

export interface LaunchChallengeState {
  phase: LaunchPhase;
  litCount: number; // 0..5
  reactionMs: number | null;
  zeroTo200Ms: number | null;
}

export const MAX_TEAMS = 20;
export const MAX_RACE_GRID_CARS = 12;
export const MAX_FULL_RACE_GRID_CARS = 24;

export interface DriverProfile {
  id: string;
  name: string;
  shortCode: string; // 3-letter FIA driver code (e.g. ZHO, SAI, TSU)
  number: string;
  countryCode: string;
  driverSkill: number; // 0..10 (0.5 step) speed, late braking & overtaking aggression
}

export interface LiveryItem {
  id: string;
  teamId: string;
  url: string;
  name: string;
  filename: string;
  driverId: string | null; // Bound DriverProfile.id, or null ("通用 / 未指定")
  builtinKey?: string;     // Stable Vite glob path for built-in scanned liveries
  isCustom?: boolean;
}

export interface TeamLiveryState {
  liveryId?: string | null;
  url: string | null; // null = clean blank white/light-gray primer base
  name: string;
  finish: PaintFinish;
  driverId?: string | null;
}

export type CameraPresetId =
  | 'showroom'
  | 'nose'
  | 'sidepod'
  | 'rear'
  | 'halo'
  | 'top'
  | 'tcam'
  | 'cockpit';

export interface CameraPreset {
  id: CameraPresetId;
  label: string;
  sublabel: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export const CAMERA_PRESETS: CameraPreset[] = [
  {
    id: 'showroom',
    label: '展厅 3/4',
    sublabel: 'HERO',
    position: [4.35, 1.55, 4.45],
    target: [0, 0.42, 0.1],
    fov: 35,
  },
  {
    id: 'nose',
    label: '鼻锥',
    sublabel: 'NOSE',
    position: [1.55, 1.25, 3.85],
    target: [0, 0.34, 1.45],
    fov: 32,
  },
  {
    id: 'sidepod',
    label: '侧箱',
    sublabel: 'SIDEPOD',
    position: [4.2, 0.95, 0.25],
    target: [0, 0.48, -0.05],
    fov: 32,
  },
  {
    id: 'rear',
    label: '车尾',
    sublabel: 'REAR',
    position: [2.25, 1.22, -4.15],
    target: [0, 0.52, -0.85],
    fov: 34,
  },
  {
    id: 'halo',
    label: 'Halo',
    sublabel: 'COCKPIT',
    position: [1.42, 1.42, 1.62],
    target: [0, 0.63, 0.18],
    fov: 30,
  },
  {
    id: 'top',
    label: '俯视',
    sublabel: 'TOP',
    position: [0.01, 6.45, 0.25],
    target: [0, 0.35, 0.08],
    fov: 36,
  },
  {
    id: 'tcam',
    label: 'T-Cam',
    sublabel: 'ONBOARD',
    position: [0.0, 0.745, 0.05],
    target: [0.0, 0.34, 2.15],
    fov: 62,
  },
  {
    id: 'cockpit',
    label: '座舱视角',
    sublabel: 'DRIVER EYE',
    position: [0.0, 0.745, 0.05],
    target: [0.0, 0.34, 2.15],
    fov: 62,
  },
];

export interface TelemetryState {
  speed: number;          // 0..335 km/h
  gear: number;           // -1 (R), 0 (N), 1..8
  rpm: number;            // 4200..15000
  throttle: number;       // 0..1
  drsOpen: number;        // 0..1 smooth wing flap animation
  drsAvailable: boolean;  // true when speed >= 200 km/h (flashing green standby)
  drsEnabled: boolean;    // true when player manually opened DRS via D key (solid green)
  isRacing: boolean;
  isReversing: boolean;   // true when rolling backward (reverses wheel spin)
  brakingHeat: number;    // 0..1 glowing carbon-ceramic brake discs on high-speed decel
  backfireFlash: number;  // 0..1 blue-purple exhaust backfire burst on lift-off / downshift
  isLaunchStaging: boolean; // revving on grid while holding clutch for Lights Out
}

export interface FinishConfig {
  id: PaintFinish;
  label: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  envMapIntensity: number;
}

export const PAINT_FINISHES: Record<PaintFinish, FinishConfig> = {
  gloss: {
    id: 'gloss',
    label: '高光漆',
    roughness: 0.16,
    metalness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.45,
  },
  matte: {
    id: 'matte',
    label: '哑光漆',
    roughness: 0.62,
    metalness: 0.12,
    clearcoat: 0.12,
    clearcoatRoughness: 0.55,
    envMapIntensity: 0.85,
  },
  metallic: {
    id: 'metallic',
    label: '金属漆',
    roughness: 0.22,
    metalness: 0.72,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
    envMapIntensity: 1.75,
  },
};

export interface LightingConfig {
  id: LightingPreset;
  label: string;
  bgTop: string;
  bgBottom: string;
  accentHex: string;
  keyColor: string;
  keyIntensity: number;
  rimColor: string;
  rimIntensity: number;
  fillColor: string;
  fillIntensity: number;
  floorTint: string;
}

export const LIGHTING_PRESETS: Record<LightingPreset, LightingConfig> = {
  obsidian: {
    id: 'obsidian',
    label: '暗黑展厅',
    bgTop: '#0b0f14',
    bgBottom: '#020305',
    accentHex: '#00d2be',
    keyColor: '#f5f8ff',
    keyIntensity: 2.8,
    rimColor: '#00e5cf',
    rimIntensity: 2.2,
    fillColor: '#7ca8ff',
    fillIntensity: 0.9,
    floorTint: '#11161d',
  },
  studio: {
    id: 'studio',
    label: '棚拍白光',
    bgTop: '#16191f',
    bgBottom: '#07080a',
    accentHex: '#e2e8f0',
    keyColor: '#ffffff',
    keyIntensity: 3.4,
    rimColor: '#dbeafe',
    rimIntensity: 2.4,
    fillColor: '#e2e8f0',
    fillIntensity: 1.3,
    floorTint: '#181c22',
  },
  cyber: {
    id: 'cyber',
    label: '霓虹赛博',
    bgTop: '#07141a',
    bgBottom: '#03050a',
    accentHex: '#00f5d4',
    keyColor: '#ccf7ff',
    keyIntensity: 2.6,
    rimColor: '#ff2e93',
    rimIntensity: 2.8,
    fillColor: '#00d2be',
    fillIntensity: 1.5,
    floorTint: '#0d1520',
  },
  sunset: {
    id: 'sunset',
    label: '落日赛道',
    bgTop: '#1b110d',
    bgBottom: '#050406',
    accentHex: '#ff7b29',
    keyColor: '#ffd7b0',
    keyIntensity: 3.1,
    rimColor: '#ff5e1a',
    rimIntensity: 2.6,
    fillColor: '#5c7cfa',
    fillIntensity: 0.95,
    floorTint: '#161112',
  },
};
