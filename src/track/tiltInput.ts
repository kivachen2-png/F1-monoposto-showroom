import { TrackControlMode } from '../types';

/**
 * Monoposto-style Mobile Gyroscope / DeviceOrientation & Multi-Touch Pedals runtime state.
 * Zero per-event React `setState` and zero per-frame allocations — read inside R3F `useFrame`
 * and the 60fps physics loop via mutable ref.
 */

export type TiltPermissionStatus =
  | 'idle'
  | 'granted'
  | 'denied'
  | 'unsupported'
  | 'no_sensor';

const STORAGE_KEY_CONTROL_MODE = 'monoposto26_track_control_mode';
const STORAGE_KEY_TILT_INVERTED = 'monoposto26_tilt_inverted';

/** ~2.2° center deadzone so holding the phone steady on straights never drifts */
export const TILT_DEADZONE_DEG = 2.2;
/** ±23° full steering lock (snappy ergonomic wrist range without exaggerating phone twist) */
export const TILT_MAX_ANGLE_DEG = 23.0;
const TILT_CURVE_EXP = 1.16;
const TILT_LOWPASS_RATE = 16.5;

export interface TiltRuntimeState {
  permission: TiltPermissionStatus;
  listenerAttached: boolean;
  sensorActive: boolean;
  rawBeta: number;
  rawGamma: number;
  /** Orientation-adapted tilt angle in degrees (+ = steer left, - = steer right) */
  rawAxisDeg: number;
  /** User calibration zero-offset in degrees */
  centerOffsetDeg: number;
  /** Invert left/right tilt direction */
  inverted: boolean;
  /** Unfiltered mapped target steering (-1 right .. +1 left) */
  targetSteer: number;
  /** Low-pass filtered continuous steering consumed in `useFrame` / physics (-1..+1) */
  steer: number;
  /** Multi-touch screen THROTTLE pedal (0..1) */
  throttle: number;
  /** Multi-touch screen BRAKE pedal (0..1) */
  brake: number;
}

export function loadSavedControlMode(): TrackControlMode {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_CONTROL_MODE);
    if (raw === 'keyboard' || raw === 'gamepad' || raw === 'tilt') {
      return raw;
    }
  } catch {
    // Ignore private-browsing storage restrictions
  }
  return 'keyboard';
}

export function saveControlMode(mode: TrackControlMode): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_CONTROL_MODE, mode);
  } catch {
    // Ignore storage restrictions
  }
}

function loadSavedTiltInverted(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY_TILT_INVERTED) === '1';
  } catch {
    return false;
  }
}

export function saveTiltInverted(inverted: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_TILT_INVERTED, inverted ? '1' : '0');
  } catch {
    // Ignore storage restrictions
  }
}

export function createInitialTiltState(): TiltRuntimeState {
  return {
    permission: 'idle',
    listenerAttached: false,
    sensorActive: false,
    rawBeta: 0,
    rawGamma: 0,
    rawAxisDeg: 0,
    centerOffsetDeg: 0,
    inverted: typeof window !== 'undefined' ? loadSavedTiltInverted() : false,
    targetSteer: 0,
    steer: 0,
    throttle: 0,
    brake: 0,
  };
}

/**
 * Resolves current landscape/portrait screen angle (`0`, `90`, `-90`, `270`, `180`)
 * across modern `screen.orientation.angle` and iOS Safari legacy `window.orientation`.
 */
export function getScreenOrientationAngle(): number {
  if (typeof window === 'undefined') return 90;
  const scrAngle = window.screen?.orientation?.angle;
  if (typeof scrAngle === 'number') {
    return scrAngle;
  }
  const legacyAngle = (window as Window & { orientation?: number }).orientation;
  if (typeof legacyAngle === 'number') {
    return legacyAngle;
  }
  return window.innerWidth >= window.innerHeight ? 90 : 0;
}

/**
 * Computes orientation-adapted wheel tilt angle in degrees (+ = left turn, - = right turn).
 * Uses `asin(sin(beta))` gravity projection so holding the phone upright near 90° vertical
 * never suffers from W3C Euler gimbal-flip jumps when leaning slightly forward.
 */
function computeLandscapeWheelDeg(beta: number, gamma: number): number {
  const angle = getScreenOrientationAngle();
  const betaRad = (beta * Math.PI) / 180;
  const gammaRad = (gamma * Math.PI) / 180;

  if (angle === 90) {
    // Landscape-Primary (top/Dynamic Island on LEFT hand):
    // Steer left (CCW) -> left hand goes down -> beta < 0 -> -tiltY > 0
    const tiltYDeg = (Math.asin(Math.max(-1, Math.min(1, Math.sin(betaRad)))) * 180) / Math.PI;
    return -tiltYDeg;
  }

  if (angle === -90 || angle === 270) {
    // Landscape-Secondary (top/Dynamic Island on RIGHT hand):
    // Steer left (CCW) -> right hand goes up -> beta > 0 -> +tiltY > 0
    const tiltYDeg = (Math.asin(Math.max(-1, Math.min(1, Math.sin(betaRad)))) * 180) / Math.PI;
    return tiltYDeg;
  }

  // Portrait fallback (e.g., iOS Portrait Orientation Lock enabled or quick portrait test)
  const ux = Math.max(-1, Math.min(1, -Math.cos(betaRad) * Math.sin(gammaRad)));
  const tiltXDeg = (Math.asin(ux) * 180) / Math.PI;
  return angle === 180 ? -tiltXDeg : tiltXDeg;
}

/**
 * Maps calibrated tilt degrees to Monoposto steering range `[-1..+1]`
 * (+1 = full left lock, -1 = full right lock) with 2.2° deadzone and ±23° full lock.
 */
export function mapTiltDegToSteer(
  rawAxisDeg: number,
  centerOffsetDeg: number,
  inverted: boolean
): number {
  let delta = rawAxisDeg - centerOffsetDeg;
  if (inverted) {
    delta = -delta;
  }
  const absDeg = Math.abs(delta);
  if (absDeg <= TILT_DEADZONE_DEG) {
    return 0;
  }
  const span = Math.max(1, TILT_MAX_ANGLE_DEG - TILT_DEADZONE_DEG);
  const norm = Math.min(1, (absDeg - TILT_DEADZONE_DEG) / span);
  return Math.sign(delta) * Math.pow(norm, TILT_CURVE_EXP);
}

/**
 * Calibrates current phone holding tilt as the new `0°` steering center.
 */
export function calibrateTiltCenter(state: TiltRuntimeState): void {
  state.centerOffsetDeg = Math.max(-28, Math.min(28, state.rawAxisDeg));
  state.targetSteer = 0;
  state.steer = 0;
}

/**
 * Toggles left/right tilt steering inversion and persists preference to `localStorage`.
 */
export function toggleTiltDirection(state: TiltRuntimeState): boolean {
  state.inverted = !state.inverted;
  saveTiltInverted(state.inverted);
  state.targetSteer = mapTiltDegToSteer(
    state.rawAxisDeg,
    state.centerOffsetDeg,
    state.inverted
  );
  return state.inverted;
}

/**
 * Lightweight frame-rate-independent low-pass filter run inside R3F `useFrame`
 * (zero allocations, zero React `setState`).
 */
export function pollTiltInFrame(state: TiltRuntimeState, dt: number): void {
  const clampedDt = Math.min(Math.max(dt, 0.001), 0.05);
  const alpha = 1 - Math.exp(-clampedDt * TILT_LOWPASS_RATE);
  state.steer += (state.targetSteer - state.steer) * alpha;
  if (Math.abs(state.steer) < 0.0015 && state.targetSteer === 0) {
    state.steer = 0;
  }
}

type DeviceOrientationEventWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

let activeOrientationListener: ((e: DeviceOrientationEvent) => void) | null = null;
let sensorWatchdogTimer: number | null = null;

export function detachTiltOrientationListener(state: TiltRuntimeState): void {
  if (sensorWatchdogTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(sensorWatchdogTimer);
    sensorWatchdogTimer = null;
  }
  if (activeOrientationListener && typeof window !== 'undefined') {
    window.removeEventListener('deviceorientation', activeOrientationListener);
    activeOrientationListener = null;
  }
  state.listenerAttached = false;
  state.targetSteer = 0;
  state.steer = 0;
}

function bindOrientationEvents(
  state: TiltRuntimeState,
  onStatusChange?: (status: TiltPermissionStatus) => void
): void {
  if (typeof window === 'undefined') return;

  if (!activeOrientationListener) {
    activeOrientationListener = (e: DeviceOrientationEvent) => {
      if (typeof e.beta !== 'number' || typeof e.gamma !== 'number') {
        return;
      }
      state.rawBeta = e.beta;
      state.rawGamma = e.gamma;
      state.rawAxisDeg = computeLandscapeWheelDeg(e.beta, e.gamma);
      state.targetSteer = mapTiltDegToSteer(
        state.rawAxisDeg,
        state.centerOffsetDeg,
        state.inverted
      );

      // One-time transition when real hardware gyroscope readings arrive
      if (!state.sensorActive) {
        state.sensorActive = true;
        state.permission = 'granted';
        if (sensorWatchdogTimer !== null) {
          window.clearTimeout(sensorWatchdogTimer);
          sensorWatchdogTimer = null;
        }
        onStatusChange?.('granted');
      }
    };
    window.addEventListener('deviceorientation', activeOrientationListener, {
      passive: true,
    });
  }

  state.listenerAttached = true;

  // Watchdog: if no numeric beta/gamma arrives within 950ms (e.g. desktop Mac/PC without gyro),
  // surface a non-blocking lightweight notice without throwing or blanking the screen.
  if (!state.sensorActive) {
    if (sensorWatchdogTimer !== null) {
      window.clearTimeout(sensorWatchdogTimer);
    }
    sensorWatchdogTimer = window.setTimeout(() => {
      sensorWatchdogTimer = null;
      if (!state.sensorActive && state.permission === 'granted') {
        state.permission = 'no_sensor';
        onStatusChange?.('no_sensor');
      }
    }, 950);
  }
}

/**
 * MUST be invoked synchronously inside a direct user click/tap gesture callback
 * so iOS 13+ Safari allows `DeviceOrientationEvent.requestPermission()`.
 */
export function requestTiltPermissionFromUserGesture(
  state: TiltRuntimeState,
  onStatusChange?: (status: TiltPermissionStatus) => void
): Promise<TiltPermissionStatus> {
  if (typeof window === 'undefined' || typeof window.DeviceOrientationEvent === 'undefined') {
    state.permission = 'unsupported';
    onStatusChange?.('unsupported');
    return Promise.resolve('unsupported');
  }

  const OrientationCtor =
    window.DeviceOrientationEvent as DeviceOrientationEventWithPermission;

  if (typeof OrientationCtor.requestPermission === 'function') {
    try {
      // Synchronous invocation inside user click event handler (critical for iPhone Safari)
      const permPromise = OrientationCtor.requestPermission();
      return permPromise
        .then((result) => {
          if (result === 'granted') {
            state.permission = 'granted';
            onStatusChange?.('granted');
            bindOrientationEvents(state, onStatusChange);
            return 'granted' as const;
          }
          state.permission = 'denied';
          onStatusChange?.('denied');
          return 'denied' as const;
        })
        .catch(() => {
          state.permission = 'denied';
          onStatusChange?.('denied');
          return 'denied' as const;
        });
    } catch {
      state.permission = 'denied';
      onStatusChange?.('denied');
      return Promise.resolve('denied');
    }
  }

  // Android / non-permission browsers: attach passive `deviceorientation` immediately
  state.permission = state.sensorActive ? 'granted' : 'granted';
  onStatusChange?.('granted');
  bindOrientationEvents(state, onStatusChange);
  return Promise.resolve('granted');
}
