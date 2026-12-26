/**
 * Browser-native Gamepad API (`standard` mapping: PS4 DualShock 4 / DualSense / Xbox)
 * zero-allocation runtime state & helpers for TRACK RUN.
 */

export interface GamepadRuntimeState {
  connected: boolean;
  index: number;
  id: string;
  /** R2 / RT (`buttons[7].value`), 0..1 continuous linear throttle */
  throttle: number;
  /** L2 / LT (`buttons[6].value`), 0..1 continuous linear brake */
  brake: number;
  /** L3 horizontal (`axes[0]`), -1 (right) .. +1 (left) with 0.10 deadzone & nonlinear curve */
  steer: number;
  /** Edge-trigger latches so action buttons fire once per press */
  prevDrsPressed: boolean;
  prevGearPressed: boolean;
  prevRestartPressed: boolean;
  /** Pending haptic rumble request consumed inside `useFrame` */
  pendingRumble: {
    durationMs: number;
    strong: number;
    weak: number;
    timestamp: number;
  } | null;
  lastRumbleAt: number;
}

export function createInitialGamepadState(): GamepadRuntimeState {
  return {
    connected: false,
    index: -1,
    id: '',
    throttle: 0,
    brake: 0,
    steer: 0,
    prevDrsPressed: false,
    prevGearPressed: false,
    prevRestartPressed: false,
    pendingRumble: null,
    lastRumbleAt: 0,
  };
}

const TRIGGER_DEADZONE = 0.02;
const STICK_DEADZONE = 0.10;
const STICK_CURVE_EXP = 1.35;

function normalizeTrigger(raw: number | undefined): number {
  if (!raw || raw <= TRIGGER_DEADZONE) return 0;
  if (raw >= 0.995) return 1;
  return Math.min(1, Math.max(0, (raw - TRIGGER_DEADZONE) / (1 - TRIGGER_DEADZONE)));
}

/**
 * Maps `axes[0]` (-1 left .. +1 right in standard Gamepad layout)
 * to Monoposto steering sign (+1 left .. -1 right), applying a 0.10 radial deadzone
 * and gentle 1.35 power curve for fine high-speed center precision.
 */
function mapAnalogSteer(rawAxisX: number | undefined): number {
  const x = -(rawAxisX ?? 0);
  const absX = Math.abs(x);
  if (absX <= STICK_DEADZONE) return 0;
  const norm = Math.min(1, (absX - STICK_DEADZONE) / (1 - STICK_DEADZONE));
  return Math.sign(x) * Math.pow(norm, STICK_CURVE_EXP);
}

function isButtonPressed(btn: GamepadButton | undefined): boolean {
  if (!btn) return false;
  return Boolean(btn.pressed || btn.value > 0.5);
}

/**
 * Selects the best active gamepad from `navigator.getGamepads()`,
 * preferring `mapping === 'standard'` (PS4 DualShock 4 / Xbox).
 */
export function findActiveGamepad(): Gamepad | null {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
    return null;
  }
  let pads: (Gamepad | null)[];
  try {
    pads = navigator.getGamepads();
  } catch {
    return null;
  }
  if (!pads) return null;

  let fallback: Gamepad | null = null;
  for (let i = 0; i < pads.length; i++) {
    const gp = pads[i];
    if (!gp || !gp.connected) continue;
    if (gp.mapping === 'standard') {
      return gp;
    }
    if (!fallback) {
      fallback = gp;
    }
  }
  return fallback;
}

export interface GamepadEdgeCallbacks {
  onToggleDrs: () => void;
  onToggleGear: () => void;
  onRestart: () => void;
  onConnectionDetected: (connected: boolean) => void;
}

/**
 * Polls `navigator.getGamepads()` once per R3F `useFrame` with zero allocations and zero per-frame React state updates.
 */
export function pollGamepadInFrame(
  state: GamepadRuntimeState,
  trackRunActive: boolean,
  callbacks: GamepadEdgeCallbacks
): Gamepad | null {
  const gp = findActiveGamepad();

  if (!gp) {
    state.throttle = 0;
    state.brake = 0;
    state.steer = 0;
    state.prevDrsPressed = false;
    state.prevGearPressed = false;
    state.prevRestartPressed = false;
    state.pendingRumble = null;
    if (state.connected) {
      state.connected = false;
      state.index = -1;
      state.id = '';
      callbacks.onConnectionDetected(false);
    }
    return null;
  }

  // One-time connection transition (covers browsers that only expose gamepads after first button press)
  if (!state.connected || state.index !== gp.index) {
    const wasConnected = state.connected;
    state.connected = true;
    state.index = gp.index;
    state.id = gp.id;
    if (!wasConnected) {
      callbacks.onConnectionDetected(true);
    }
  }

  const buttons = gp.buttons;
  const axes = gp.axes;

  // 1. Continuous analog triggers & left stick
  // R2 / RT = buttons[7], L2 / LT = buttons[6], L3 horizontal = axes[0]
  state.throttle = normalizeTrigger(buttons[7]?.value);
  state.brake = normalizeTrigger(buttons[6]?.value);
  state.steer = mapAnalogSteer(axes[0]);

  // 2. Edge-triggered function buttons (active during TRACK RUN only)
  // R1 / RB (buttons[5]) or Cross / A (buttons[0]) -> Toggle DRS
  const drsPressed = isButtonPressed(buttons[5]) || isButtonPressed(buttons[0]);
  // Triangle / Y (buttons[3]) -> Toggle D / R Gear
  const gearPressed = isButtonPressed(buttons[3]);
  // Square / X (buttons[2]) -> Restart Race / Reset 5 Red Lights
  const restartPressed = isButtonPressed(buttons[2]);

  if (trackRunActive) {
    if (drsPressed && !state.prevDrsPressed) {
      callbacks.onToggleDrs();
    }
    if (gearPressed && !state.prevGearPressed) {
      callbacks.onToggleGear();
    }
    if (restartPressed && !state.prevRestartPressed) {
      callbacks.onRestart();
    }
  }

  state.prevDrsPressed = drsPressed;
  state.prevGearPressed = gearPressed;
  state.prevRestartPressed = restartPressed;

  // 3. Optional dual-rumble haptic feedback (strictly guarded for Safari compatibility)
  if (trackRunActive && state.pendingRumble) {
    const req = state.pendingRumble;
    state.pendingRumble = null;
    const now = performance.now();
    if (now - state.lastRumbleAt >= 90 && now - req.timestamp < 180) {
      state.lastRumbleAt = now;
      playSafeGamepadRumble(gp, req.durationMs, req.strong, req.weak);
    }
  }

  return gp;
}

type VibrationActuatorLike = {
  playEffect?: (
    type: string,
    params: {
      startDelay?: number;
      duration: number;
      weakMagnitude: number;
      strongMagnitude: number;
    }
  ) => Promise<unknown> | void;
};

/**
 * Safely triggers `gamepad.vibrationActuator?.playEffect('dual-rumble', ...)`.
 * Silently no-ops on Safari or controllers without rumble actuators.
 */
export function playSafeGamepadRumble(
  gp: Gamepad,
  durationMs: number,
  strongMagnitude: number,
  weakMagnitude: number
): void {
  try {
    const actuator = (
      gp as Gamepad & { vibrationActuator?: VibrationActuatorLike | null }
    ).vibrationActuator;
    if (typeof actuator?.playEffect !== 'function') return;
    const maybePromise = actuator.playEffect('dual-rumble', {
      startDelay: 0,
      duration: Math.max(20, Math.min(260, Math.round(durationMs))),
      strongMagnitude: Math.max(0, Math.min(1, strongMagnitude)),
      weakMagnitude: Math.max(0, Math.min(1, weakMagnitude)),
    });
    if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
      (maybePromise as Promise<unknown>).catch(() => {
        // Silently ignore unsupported effect rejections on Safari / macOS
      });
    }
  } catch {
    // Silently skip on browsers without GamepadHapticActuator support
  }
}

/**
 * Queues a non-blocking haptic pulse from the physics loop to be played on the next `useFrame` poll.
 */
export function queueGamepadRumble(
  state: GamepadRuntimeState,
  durationMs: number,
  strong: number,
  weak: number
): void {
  if (!state.connected) return;
  const now = performance.now();
  if (now - state.lastRumbleAt < 90) return;
  // Keep stronger pending impulse if multiple events happen within the same frame
  if (
    state.pendingRumble &&
    state.pendingRumble.strong + state.pendingRumble.weak >= strong + weak
  ) {
    return;
  }
  state.pendingRumble = {
    durationMs,
    strong,
    weak,
    timestamp: now,
  };
}
