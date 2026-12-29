import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Upload, X } from 'lucide-react';
import { ShowroomScene } from './scene/ShowroomScene';
import { ShowroomHUD } from './components/ShowroomHUD';
import { StudioDrawer } from './components/StudioDrawer';
import {
  TeamManagerModal,
  TeamModalViewMode,
} from './components/TeamManagerModal';
import { F1EngineAudio } from './audio/engineAudio';
import {
  clampRating0To10,
  cloneDefaultTeams,
  DEFAULT_DRIVER_SKILL,
  DEFAULT_TEAMS,
  getBuiltinTeamDefaultSpeed,
  MAX_TEAMS,
  TeamConfig,
  wrapTeamIndex,
} from './data/teams';
import { cloneDefaultLiveriesByTeam } from './data/liveryRegistry';
import {
  buildDefaultActiveSelections,
  loadGarageFromIndexedDB,
  persistGarageToIndexedDB,
  resetGarageInIndexedDB,
} from './data/garageDb';
import {
  CircuitGeometryData,
  TRACK_CIRCUITS,
  findClosestTrackSample,
  TRACK_HALF_WIDTH,
  TRACK_WALL_LIMIT,
} from './track/circuitData';
import {
  CarPerformanceProfile,
  computeCarLateralGripMs2,
  computeCarStraightAccel,
  computeCornerExitTractionMul,
  computeRaceStandings,
  createRandomizedRaceGrid,
  getCarPerformance,
  resolvePlayerActiveDriver,
  stepAiCarsAndCollisions,
} from './track/raceEngine';
import {
  createInitialGamepadState,
  findActiveGamepad,
  GamepadRuntimeState,
  queueGamepadRumble,
} from './track/gamepadInput';
import {
  calibrateTiltCenter,
  createInitialTiltState,
  detachTiltOrientationListener,
  loadSavedControlMode,
  requestTiltPermissionFromUserGesture,
  saveControlMode,
  TiltPermissionStatus,
  TiltRuntimeState,
  toggleTiltDirection,
} from './track/tiltInput';
import {
  AiCarState,
  AppMode,
  CameraPresetId,
  CollisionSparkBurst,
  LaunchChallengeState,
  LiveryItem,
  PaintFinish,
  RaceGridSize,
  RaceLapTarget,
  TeamLiveryState,
  TelemetryState,
  TireCompound,
  TrackCameraMode,
  TrackCarPose,
  TrackControlMode,
  TrackGearMode,
  TrackId,
  TrackRunHudState,
  TrackSessionMode,
} from './types';

const GEAR_THRESHOLDS = [0, 82, 128, 170, 210, 248, 282, 312, 340];

function computeGearAndRpm(speed: number, isRacing: boolean): {
  gear: number;
  rpm: number;
} {
  if (speed < 1.5 && !isRacing) {
    return { gear: 0, rpm: 4200 };
  }
  let gear = 1;
  for (let g = 1; g <= 8; g++) {
    if (speed <= GEAR_THRESHOLDS[g]) {
      gear = g;
      break;
    }
    gear = 8;
  }
  const low = GEAR_THRESHOLDS[gear - 1];
  const high = GEAR_THRESHOLDS[gear];
  const ratio = Math.min(1, Math.max(0, (speed - low) / Math.max(1, high - low)));
  const baseRpm = gear === 1 ? 6500 : 10400;
  const rpm = baseRpm + ratio * (14850 - baseRpm);
  return { gear, rpm };
}

/**
 * Downscale uploaded livery to at most 1024x1024 dataURL so it stays crisp,
 * Safari VRAM friendly, and compact for permanent IndexedDB persistence.
 */
function fileToOptimizedDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image'));
      img.onload = () => {
        const maxDim = 1024;
        const scale = Math.min(
          1,
          maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
        );
        const w = Math.max(1, Math.round((img.naturalWidth || maxDim) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || maxDim) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function App() {
  // Dual-mode state: 'carousel' (Dynamic infinite Coverflow) vs 'detail' (Single-car studio)
  const [mode, setMode] = useState<AppMode>('carousel');
  // Unbounded virtual index wrapping smoothly across teams.length
  const [virtualIndex, setVirtualIndex] = useState<number>(0);

  // Dynamic F1 Teams (up to MAX_TEAMS = 20), per-team Livery Library, and Active Selection (persisted in IndexedDB)
  const [teams, setTeams] = useState<TeamConfig[]>(() => cloneDefaultTeams());
  const [liveriesByTeam, setLiveriesByTeam] = useState<
    Record<string, LiveryItem[]>
  >(() => cloneDefaultLiveriesByTeam());
  const [teamLiveries, setTeamLiveries] = useState<
    Record<string, TeamLiveryState>
  >(() =>
    buildDefaultActiveSelections(
      cloneDefaultTeams(),
      cloneDefaultLiveriesByTeam()
    )
  );
  const [teamManagerOpen, setTeamManagerOpen] = useState<boolean>(false);
  const [teamModalViewMode, setTeamModalViewMode] =
    useState<TeamModalViewMode>('all');
  const teamManagerOpenRef = useRef<boolean>(false);
  teamManagerOpenRef.current = teamManagerOpen;
  const [overLimitDetected, setOverLimitDetected] = useState<boolean>(false);
  const [overLimitToastDismissed, setOverLimitToastDismissed] =
    useState<boolean>(false);
  const idbHydratedRef = useRef<boolean>(false);

  const teamsRef = useRef(teams);
  teamsRef.current = teams;
  const liveriesByTeamRef = useRef(liveriesByTeam);
  liveriesByTeamRef.current = liveriesByTeam;
  const teamLiveriesRef = useRef(teamLiveries);
  teamLiveriesRef.current = teamLiveries;

  // Hydrate full garage (teams, drivers, logos, liveries, selections) from IndexedDB on startup
  useEffect(() => {
    let cancelled = false;
    void loadGarageFromIndexedDB().then((snap) => {
      if (cancelled) return;
      setTeams(snap.teams);
      setLiveriesByTeam(snap.liveriesByTeam);
      setTeamLiveries(snap.activeSelections);
      setOverLimitDetected(snap.overLimitDetected);
      idbHydratedRef.current = true;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Auto-persist any team, driver, logo, or livery changes to IndexedDB
  useEffect(() => {
    if (!idbHydratedRef.current) return;
    void persistGarageToIndexedDB({ teams });
  }, [teams]);

  useEffect(() => {
    if (!idbHydratedRef.current) return;
    void persistGarageToIndexedDB({ liveriesByTeam });
  }, [liveriesByTeam]);

  useEffect(() => {
    if (!idbHydratedRef.current) return;
    void persistGarageToIndexedDB({ activeSelections: teamLiveries });
  }, [teamLiveries]);

  const [activePreset, setActivePreset] = useState<CameraPresetId>('showroom');
  const [presetTrigger, setPresetTrigger] = useState<number>(0);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [showDriver, setShowDriver] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);

  // TRACK LAB states
  const [tireCompound, setTireCompound] = useState<TireCompound>('soft');
  const [steerAngleDeg, setSteerAngleDeg] = useState<number>(0);
  const [windTunnelEnabled, setWindTunnelEnabled] = useState<boolean>(false);
  const [photoMode, setPhotoMode] = useState<boolean>(false);
  const [launchState, setLaunchState] = useState<LaunchChallengeState>({
    phase: 'idle',
    litCount: 0,
    reactionMs: null,
    zeroTo200Ms: null,
  });

  // TRACK RUN (F1 Circuit Test Drive & 12/24-Car Grand Prix Race Mode) state & high-frequency refs
  const [trackRunActive, setTrackRunActive] = useState<boolean>(false);
  const [trackId, setTrackId] = useState<TrackId>('practice1');
  const [trackSessionMode, setTrackSessionMode] = useState<TrackSessionMode>('practice');
  const [raceGridSize, setRaceGridSize] = useState<RaceGridSize>(12);
  const [raceTotalLaps, setRaceTotalLaps] = useState<RaceLapTarget>(3);
  const [aiCars, setAiCars] = useState<AiCarState[]>([]);
  const [trackCamMode, setTrackCamMode] = useState<TrackCameraMode>('chase');
  const [trackStartLightsLit, setTrackStartLightsLit] = useState<number>(0);
  const [trackRunHud, setTrackRunHud] = useState<TrackRunHudState>({
    active: false,
    trackId: 'practice1',
    sessionMode: 'practice',
    raceTotalLaps: 3,
    raceGridSize: 12,
    camMode: 'chase',
    gearMode: 'D',
    startPhase: 'countdown',
    startLightsLit: 0,
    reactionMs: null,
    isOffTrack: false,
    inSlipstream: false,
    lapCount: 1,
    currentLapMs: 0,
    bestLapMs: null,
    carX: 0,
    carZ: 0,
    carHeading: 0,
    playerGridSlot: 0,
    playerDriverShortCode: 'DRV',
    standings: [],
    raceFinished: false,
    raceFinishPosition: null,
    raceTotalTimeMs: null,
  });

  const trackRunActiveRef = useRef<boolean>(false);
  const trackIdRef = useRef<TrackId>('practice1');
  const trackSessionModeRef = useRef<TrackSessionMode>('practice');
  const raceGridSizeRef = useRef<RaceGridSize>(12);
  const raceTotalLapsRef = useRef<RaceLapTarget>(3);
  const playerDriverShortCodeRef = useRef<string>('DRV');
  const aiCarsRef = useRef<AiCarState[]>([]);
  // Always holds the active circuit's CatmullRomCurve3, centerline samples, and startSample
  const trackDataRef = useRef<CircuitGeometryData>(TRACK_CIRCUITS['practice1']);
  const bestLapsByTrackRef = useRef<Record<TrackId, number | null>>({
    practice1: null,
    shanghai: null,
  });
  const trackCamModeRef = useRef<TrackCameraMode>('chase');

  useEffect(() => {
    trackIdRef.current = trackId;
    trackDataRef.current = TRACK_CIRCUITS[trackId];
  }, [trackId]);
  const trackStartTimersRef = useRef<number[]>([]);
  const collisionSparksRef = useRef<CollisionSparkBurst[]>([]);
  const lastCollisionFeedbackTimeRef = useRef(0);
  const lastSparkEmitTimeRef = useRef(0);
  const trackPoseRef = useRef<TrackCarPose>({
    x: 0,
    z: 0,
    heading: 0,
    bodyRoll: 0,
    steerAngleDeg: 0,
    wallRubFlash: 0,
    impactShake: 0,
  });
  const trackKeysRef = useRef({ left: false, right: false, brake: false });
  const [gamepadConnected, setGamepadConnected] = useState<boolean>(() =>
    Boolean(findActiveGamepad())
  );
  const gamepadInputRef = useRef<GamepadRuntimeState>(
    createInitialGamepadState()
  );
  const gamepadThrottleBarRef = useRef<HTMLDivElement | null>(null);
  const gamepadBrakeBarRef = useRef<HTMLDivElement | null>(null);
  const lastKerbRumbleTimeRef = useRef<number>(0);

  // TRACK RUN Control Mode ('keyboard' | 'gamepad' | 'tilt', persisted in localStorage) + Gyroscope/Touch Pedal refs
  const [trackControlMode, setTrackControlMode] = useState<TrackControlMode>(() =>
    loadSavedControlMode()
  );
  const trackControlModeRef = useRef<TrackControlMode>(trackControlMode);
  trackControlModeRef.current = trackControlMode;
  const [controlPickerOpen, setControlPickerOpen] = useState<boolean>(false);
  const [isPreRaceStaging, setIsPreRaceStaging] = useState<boolean>(false);
  const controlPickerOpenRef = useRef<boolean>(false);
  controlPickerOpenRef.current = controlPickerOpen;
  const isPreRaceStagingRef = useRef<boolean>(false);
  isPreRaceStagingRef.current = isPreRaceStaging;

  const tiltInputRef = useRef<TiltRuntimeState>(createInitialTiltState());
  const tiltSteerDotRef = useRef<HTMLDivElement | null>(null);
  const [tiltPermission, setTiltPermission] = useState<TiltPermissionStatus>('idle');
  const [tiltInverted, setTiltInverted] = useState<boolean>(
    () => tiltInputRef.current.inverted
  );
  const [tiltToastMsg, setTiltToastMsg] = useState<string | null>(null);
  const tiltToastTimerRef = useRef<number | null>(null);

  const showTiltToast = useCallback((msg: string, durationMs = 2400) => {
    setTiltToastMsg(msg);
    if (tiltToastTimerRef.current !== null) {
      window.clearTimeout(tiltToastTimerRef.current);
    }
    tiltToastTimerRef.current = window.setTimeout(() => {
      tiltToastTimerRef.current = null;
      setTiltToastMsg(null);
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (tiltToastTimerRef.current !== null) {
        window.clearTimeout(tiltToastTimerRef.current);
      }
      detachTiltOrientationListener(tiltInputRef.current);
    };
  }, []);

  const handleGamepadConnectionChange = useCallback((connected: boolean) => {
    setGamepadConnected((prev) => (prev === connected ? prev : connected));
  }, []);

  useEffect(() => {
    const syncGamepadPresence = () => {
      const gp = findActiveGamepad();
      const isConn = Boolean(gp);
      gamepadInputRef.current.connected = isConn;
      gamepadInputRef.current.index = gp ? gp.index : -1;
      gamepadInputRef.current.id = gp ? gp.id : '';
      if (!isConn) {
        gamepadInputRef.current.throttle = 0;
        gamepadInputRef.current.brake = 0;
        gamepadInputRef.current.steer = 0;
        gamepadInputRef.current.pendingRumble = null;
      }
      setGamepadConnected((prev) => (prev === isConn ? prev : isConn));
    };
    syncGamepadPresence();
    window.addEventListener('gamepadconnected', syncGamepadPresence);
    window.addEventListener('gamepaddisconnected', syncGamepadPresence);
    return () => {
      window.removeEventListener('gamepadconnected', syncGamepadPresence);
      window.removeEventListener('gamepaddisconnected', syncGamepadPresence);
    };
  }, []);
  const trackSimRef = useRef({
    sampleIdx: 0,
    steerInput: 0,
    gearMode: 'D' as TrackGearMode,
    moveDir: 1 as 1 | -1,
    startPhase: 'countdown' as 'countdown' | 'go' | 'jump_start',
    startLightsLit: 0,
    lightsOutFired: false,
    lightsOutTime: 0,
    reactionMs: null as number | null,
    isOffTrack: false,
    inSlipstream: false,
    playerGridSlot: 0,
    crossedInitialStart: true,
    passedMidLap: false,
    totalProgress: 0,
    lapCount: 1,
    lapStartTime: 0,
    lapRunning: false,
    bestLapMs: null as number | null,
    currentLapMs: 0,
    raceFinished: false,
    raceFinishPosition: null as number | null,
    raceTotalTimeMs: null as number | null,
  });

  const clearTrackStartTimers = useCallback(() => {
    for (const id of trackStartTimersRef.current) {
      window.clearTimeout(id);
    }
    trackStartTimersRef.current = [];
  }, []);

  useEffect(() => () => clearTrackStartTimers(), [clearTrackStartTimers]);

  const captureCanvasRef = useRef<(() => string | null) | null>(null);
  const launchPhaseRef = useRef<LaunchChallengeState['phase']>('idle');
  const launchTimersRef = useRef<number[]>([]);
  const lightsOutTimeRef = useRef<number>(0);
  const launchStartTimeRef = useRef<number>(0);
  const autoSprintActiveRef = useRef<boolean>(false);
  const zeroTo200RecordedRef = useRef<boolean>(false);

  const clearLaunchTimers = useCallback(() => {
    for (const id of launchTimersRef.current) {
      window.clearTimeout(id);
    }
    launchTimersRef.current = [];
  }, []);

  useEffect(() => () => clearLaunchTimers(), [clearLaunchTimers]);

  const activeTeamIdx = wrapTeamIndex(virtualIndex, teams.length);
  const rawActiveTeam = teams[activeTeamIdx] ?? teams[0];
  const activeTeam: TeamConfig = { ...rawActiveTeam, index: activeTeamIdx };
  const activeTeamRef = useRef(activeTeam);
  activeTeamRef.current = activeTeam;
  const activeLivery = teamLiveries[activeTeam.id] ?? {
    liveryId: null,
    url: null,
    name: '素车白底（空白基础贴图）',
    finish: 'gloss',
    driverId: null,
  };
  const activeTeamLiveryList: LiveryItem[] =
    liveriesByTeam[activeTeam.id] ?? [];

  // Unified F1 car + driver performance profile shared 1:1 with AI cars (zero per-frame GC churn)
  const activePlayerPerf = useMemo<CarPerformanceProfile>(() => {
    const playerCarSpeed = clampRating0To10(
      activeTeam.carSpeed,
      getBuiltinTeamDefaultSpeed(activeTeam.id)
    );
    const { driver } = resolvePlayerActiveDriver(
      activeTeam,
      activeLivery,
      activeTeamLiveryList
    );
    const playerDriverSkill = clampRating0To10(
      driver?.driverSkill,
      DEFAULT_DRIVER_SKILL
    );
    return getCarPerformance(playerCarSpeed, playerDriverSkill);
  }, [activeTeam, activeLivery, activeTeamLiveryList]);
  const playerPerfRef = useRef<CarPerformanceProfile>(activePlayerPerf);
  playerPerfRef.current = activePlayerPerf;

  // Real-time mutable telemetry ref (read at 60fps by Three.js without React re-renders)
  const telemetryRef = useRef<TelemetryState>({
    speed: 0,
    gear: 0,
    rpm: 4200,
    throttle: 0,
    drsOpen: 0,
    drsAvailable: false,
    drsEnabled: false,
    isRacing: false,
    isReversing: false,
    brakingHeat: 0,
    backfireFlash: 0,
    isLaunchStaging: false,
  });
  const drsEnabledRef = useRef<boolean>(false);
  const drsStudioAutoSuppressedRef = useRef<boolean>(false);

  const [hudTelemetry, setHudTelemetry] = useState<TelemetryState>({
    ...telemetryRef.current,
  });

  const isHoldingRef = useRef<boolean>(false);
  const audioRef = useRef<F1EngineAudio | null>(null);

  // Carousel swipe/drag tracking refs
  const pointerDownRef = useRef<{ x: number; active: boolean }>({ x: 0, active: false });
  const wasDraggingRef = useRef<boolean>(false);
  const wheelCooldownRef = useRef<number>(0);

  useEffect(() => {
    const audio = new F1EngineAudio();
    audioRef.current = audio;
    return () => {
      audio.dispose();
    };
  }, []);

  useEffect(() => {
    audioRef.current?.setMuted(isMuted);
  }, [isMuted]);

  const handleStartLaunchChallenge = useCallback(() => {
    clearLaunchTimers();
    autoSprintActiveRef.current = false;
    zeroTo200RecordedRef.current = false;
    isHoldingRef.current = false;
    drsStudioAutoSuppressedRef.current = false;
    telemetryRef.current.speed = 0;
    telemetryRef.current.drsOpen = 0;
    telemetryRef.current.isRacing = false;
    telemetryRef.current.isLaunchStaging = false;
    launchPhaseRef.current = 'ready';
    // Automatically glide into first-person F1 cockpit view for authentic grid launch immersion
    setActivePreset('cockpit');
    setPresetTrigger((n) => n + 1);
    setLaunchState({
      phase: 'ready',
      litCount: 0,
      reactionMs: null,
      zeroTo200Ms: null,
    });
  }, [clearLaunchTimers]);

  const handleExitLaunchChallenge = useCallback(() => {
    clearLaunchTimers();
    autoSprintActiveRef.current = false;
    isHoldingRef.current = false;
    telemetryRef.current.isLaunchStaging = false;
    telemetryRef.current.isRacing = false;
    launchPhaseRef.current = 'idle';
    setLaunchState({
      phase: 'idle',
      litCount: 0,
      reactionMs: null,
      zeroTo200Ms: null,
    });
  }, [clearLaunchTimers]);

  const handleRaceStart = useCallback(() => {
    if (mode !== 'detail') return;
    audioRef.current?.unlock();

    // If inside Lights Out Challenge -> holding Space/button stages the clutch & starts 5-red-light sequence
    if (launchPhaseRef.current === 'ready') {
      clearLaunchTimers();
      telemetryRef.current.speed = 0;
      telemetryRef.current.isLaunchStaging = true;
      telemetryRef.current.isRacing = false;
      launchPhaseRef.current = 'counting';
      setLaunchState({
        phase: 'counting',
        litCount: 1,
        reactionMs: null,
        zeroTo200Ms: null,
      });

      // Light up pods 2..5 every 820ms, then random FIA Lights Out delay (450..1550ms)
      for (let light = 2; light <= 5; light++) {
        const id = window.setTimeout(() => {
          if (launchPhaseRef.current !== 'counting') return;
          setLaunchState((prev) => ({ ...prev, litCount: light }));
        }, (light - 1) * 820);
        launchTimersRef.current.push(id);
      }
      const randomDelay = 4 * 820 + 450 + Math.random() * 1100;
      const goId = window.setTimeout(() => {
        if (launchPhaseRef.current !== 'counting') return;
        lightsOutTimeRef.current = performance.now();
        launchPhaseRef.current = 'go';
        setLaunchState((prev) => ({ ...prev, phase: 'go', litCount: 0 }));
      }, randomDelay);
      launchTimersRef.current.push(goId);
      return;
    }

    if (
      launchPhaseRef.current === 'counting' ||
      launchPhaseRef.current === 'go'
    ) {
      return;
    }

    isHoldingRef.current = true;
    telemetryRef.current.isRacing = true;
  }, [mode, clearLaunchTimers]);

  const handleRaceEnd = useCallback(() => {
    // Lights Out Challenge release handling
    if (launchPhaseRef.current === 'counting') {
      // Released BEFORE Lights Out -> JUMP START!
      clearLaunchTimers();
      telemetryRef.current.isLaunchStaging = false;
      telemetryRef.current.isRacing = false;
      launchPhaseRef.current = 'jump_start';
      setLaunchState((prev) => ({ ...prev, phase: 'jump_start' }));
      return;
    }

    if (launchPhaseRef.current === 'go') {
      // Released AFTER Lights Out -> Record Reaction Time & Launch 0-200 km/h sprint!
      const now = performance.now();
      const reactionMs = Math.max(1, Math.round(now - lightsOutTimeRef.current));
      launchStartTimeRef.current = now;
      zeroTo200RecordedRef.current = false;
      autoSprintActiveRef.current = true;
      telemetryRef.current.isLaunchStaging = false;
      telemetryRef.current.isRacing = true;
      launchPhaseRef.current = 'finished';
      setLaunchState({
        phase: 'finished',
        litCount: 0,
        reactionMs,
        zeroTo200Ms: null,
      });

      // Automatically lift off after 3.8s sprint so user can admire result & brake glow
      const stopId = window.setTimeout(() => {
        autoSprintActiveRef.current = false;
        telemetryRef.current.isRacing = false;
      }, 3800);
      launchTimersRef.current.push(stopId);
      return;
    }

    isHoldingRef.current = false;
    telemetryRef.current.isRacing = false;
  }, [clearLaunchTimers]);

  // Export HD PNG Poster compositing team backdrop + giant typography + WebGL 3D scene
  const handleExportPoster = useCallback(() => {
    const webglDataUrl = captureCanvasRef.current?.();
    if (!webglDataUrl) return;

    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || 1920;
      const h = img.naturalHeight || 1080;
      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const ctx = out.getContext('2d');
      if (!ctx) return;

      // 1. Studio radial gradient backdrop matching active team
      const grad = ctx.createRadialGradient(
        w * 0.5,
        h * 0.34,
        w * 0.04,
        w * 0.5,
        h * 0.45,
        Math.max(w, h) * 0.72
      );
      grad.addColorStop(0, activeTeam.bgTop);
      grad.addColorStop(0.76, activeTeam.bgBottom);
      grad.addColorStop(1, '#010203');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // 2. Giant centered backdrop team typography (vertical center at ~23% height, cleanly above car)
      ctx.save();
      const fontSize = Math.round(
        activeTeam.backdropText.length > 9 ? w * 0.095 : w * 0.13
      );
      ctx.font = `900 ${fontSize}px "Orbitron", "Arial Black", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const centerY = h * 0.23;
      const textGrad = ctx.createLinearGradient(
        0,
        centerY - fontSize * 0.5,
        0,
        centerY + fontSize * 0.5
      );
      textGrad.addColorStop(0, `${activeTeam.accentHex}55`);
      textGrad.addColorStop(0.5, 'rgba(255,255,255,0.18)');
      textGrad.addColorStop(1, 'rgba(255,255,255,0.02)');
      ctx.fillStyle = textGrad;
      ctx.fillText(activeTeam.backdropText, w * 0.5, centerY);
      ctx.restore();

      // 3. Draw live 3D WebGL frame on top
      ctx.drawImage(img, 0, 0, w, h);

      // 4. Subtle bottom-right studio badge
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.font = `700 ${Math.max(14, Math.round(w * 0.012))}px "Orbitron", sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`MONOPOSTO 26 · ${activeTeam.name.toUpperCase()}`, w - 32, h - 24);
      ctx.restore();

      const link = document.createElement('a');
      link.download = `monoposto26-${activeTeam.id}-poster.png`;
      link.href = out.toDataURL('image/png');
      link.click();
    };
    img.src = webglDataUrl;
  }, [activeTeam]);

  const handleStepTeam = useCallback((delta: number) => {
    setVirtualIndex((prev) => prev + delta);
  }, []);

  // Jump along shortest circular path in dynamic infinite N-team loop
  const handleJumpToTeam = useCallback((targetTeamIndex: number) => {
    setVirtualIndex((prev) => {
      const n = Math.max(1, teamsRef.current.length);
      const current = wrapTeamIndex(prev, n);
      let diff = targetTeamIndex - current;
      if (diff > n / 2) diff -= n;
      if (diff < -n / 2) diff += n;
      return prev + diff;
    });
  }, []);

  const handleJumpToTeamId = useCallback(
    (teamId: string) => {
      const idx = teamsRef.current.findIndex((t) => t.id === teamId);
      if (idx >= 0) {
        handleJumpToTeam(idx);
      }
    },
    [handleJumpToTeam]
  );

  // ==================== TEAM MANAGER CRUD (INDEXEDDB PERSISTED, MAX_TEAMS = 20) ====================
  const handleAddTeam = useCallback(
    (newTeam: TeamConfig) => {
      if (teamsRef.current.length >= MAX_TEAMS) return;
      const nextLen = teamsRef.current.length + 1;
      const indexedTeam: TeamConfig = {
        ...newTeam,
        index: nextLen - 1,
      };
      setTeams((prev) => {
        if (prev.length >= MAX_TEAMS) return prev;
        return [...prev, { ...indexedTeam, index: prev.length }];
      });
      setLiveriesByTeam((prev) => ({
        ...prev,
        [indexedTeam.id]: prev[indexedTeam.id] ?? [],
      }));
      setTeamLiveries((prev) => ({
        ...prev,
        [indexedTeam.id]: {
          liveryId: null,
          url: null,
          name: '素车白底（空白基础贴图）',
          finish: 'gloss',
          driverId: null,
        },
      }));
      setVirtualIndex(nextLen - 1);
    },
    []
  );

  const handleUpdateTeam = useCallback((updatedTeam: TeamConfig) => {
    const validDriverIds = new Set(updatedTeam.drivers.map((d) => d.id));

    setTeams((prev) =>
      prev.map((t, idx) =>
        t.id === updatedTeam.id ? { ...updatedTeam, index: idx } : { ...t, index: idx }
      )
    );

    // Unbind any livery whose driver seat was deleted from this team
    setLiveriesByTeam((prev) => {
      const list = prev[updatedTeam.id];
      if (!list) return prev;
      const changed = list.some(
        (item) => item.driverId !== null && !validDriverIds.has(item.driverId)
      );
      if (!changed) return prev;
      return {
        ...prev,
        [updatedTeam.id]: list.map((item) =>
          item.driverId && !validDriverIds.has(item.driverId)
            ? { ...item, driverId: null }
            : item
        ),
      };
    });

    setTeamLiveries((prev) => {
      const cur = prev[updatedTeam.id];
      if (!cur || !cur.driverId || validDriverIds.has(cur.driverId)) return prev;
      return {
        ...prev,
        [updatedTeam.id]: { ...cur, driverId: null },
      };
    });
  }, []);

  const handleDeleteTeam = useCallback((teamId: string) => {
    if (teamsRef.current.length <= 1) return;
    const prevList = teamsRef.current;
    const deletedIdx = prevList.findIndex((t) => t.id === teamId);
    if (deletedIdx < 0) return;

    const remaining = prevList
      .filter((t) => t.id !== teamId)
      .map((t, idx) => ({ ...t, index: idx }));

    setTeams(remaining);
    setOverLimitDetected(remaining.length > MAX_TEAMS);
    setLiveriesByTeam((prev) => {
      const next = { ...prev };
      delete next[teamId];
      return next;
    });
    setTeamLiveries((prev) => {
      const next = { ...prev };
      delete next[teamId];
      return next;
    });
    setVirtualIndex((prev) => {
      const currWrapped = wrapTeamIndex(prev, prevList.length);
      return Math.min(currWrapped, remaining.length - 1);
    });
  }, []);

  // Non-destructive sync: updates built-in teams' driver lineups to latest DEFAULT_TEAMS
  // while 100% preserving all custom uploaded liveries, logos, theme colors, and user-created teams!
  const handleSyncDefaultDrivers = useCallback(() => {
    const defaultDriverMap = new Map(
      DEFAULT_TEAMS.map((t) => [t.id, t.drivers.map((d) => ({ ...d }))])
    );

    setTeams((prev) =>
      prev.map((t, idx) => {
        const latestDrivers = defaultDriverMap.get(t.id);
        if (!latestDrivers) return { ...t, index: idx };
        const existingSkillById = new Map(
          t.drivers.map((d) => [d.id, d.driverSkill])
        );
        return {
          ...t,
          index: idx,
          carSpeed: clampRating0To10(t.carSpeed, getBuiltinTeamDefaultSpeed(t.id)),
          drivers: latestDrivers.map((d) => ({
            ...d,
            driverSkill: clampRating0To10(
              existingSkillById.get(d.id),
              d.driverSkill
            ),
          })),
        };
      })
    );

    // Cleanly unbind any livery whose previous driverId is no longer in the refreshed lineup
    setLiveriesByTeam((prev) => {
      const next = { ...prev };
      for (const [teamId, latestDrivers] of defaultDriverMap.entries()) {
        const list = next[teamId];
        if (!list) continue;
        const validIds = new Set(latestDrivers.map((d) => d.id));
        next[teamId] = list.map((item) =>
          item.driverId && !validIds.has(item.driverId)
            ? { ...item, driverId: null }
            : item
        );
      }
      return next;
    });

    setTeamLiveries((prev) => {
      const next = { ...prev };
      for (const [teamId, latestDrivers] of defaultDriverMap.entries()) {
        const cur = next[teamId];
        if (!cur || !cur.driverId) continue;
        const validIds = new Set(latestDrivers.map((d) => d.id));
        if (!validIds.has(cur.driverId)) {
          next[teamId] = { ...cur, driverId: null };
        }
      }
      return next;
    });
  }, []);

  const handleResetDefaultGarage = useCallback(async () => {
    const snap = await resetGarageInIndexedDB();
    setTeams(snap.teams);
    setLiveriesByTeam(snap.liveriesByTeam);
    setTeamLiveries(snap.activeSelections);
    setOverLimitDetected(false);
    setVirtualIndex(0);
  }, []);

  const handleEnterDetail = useCallback(() => {
    setMode('detail');
    setActivePreset('showroom');
    setPresetTrigger((n) => n + 1);
  }, []);

  const armTrackStartLights = useCallback(() => {
    clearTrackStartTimers();
    setTrackStartLightsLit(0);
    trackSimRef.current.startPhase = 'countdown';
    trackSimRef.current.startLightsLit = 0;
    trackSimRef.current.lightsOutFired = false;
    trackSimRef.current.reactionMs = null;

    // Illuminate 5 physical gantry red lights every 0.8s with crisp FIA beeps
    for (let i = 1; i <= 5; i++) {
      const id = window.setTimeout(() => {
        if (!trackRunActiveRef.current) return;
        if (trackSimRef.current.startPhase !== 'countdown') return;
        trackSimRef.current.startLightsLit = i;
        setTrackStartLightsLit(i);
        audioRef.current?.playStartLightBeep(false);
      }, 450 + (i - 1) * 800);
      trackStartTimersRef.current.push(id);
    }

    // Random FIA Lights Out delay (0.5s – 1.8s) after all 5 red lights are lit
    const lightsOutDelay = 450 + 4 * 800 + 500 + Math.random() * 1300;
    const goId = window.setTimeout(() => {
      if (!trackRunActiveRef.current) return;
      const now = performance.now();
      trackSimRef.current.startLightsLit = 0;
      trackSimRef.current.lightsOutFired = true;
      trackSimRef.current.lightsOutTime = now;
      setTrackStartLightsLit(0);
      if (trackSimRef.current.startPhase === 'countdown') {
        trackSimRef.current.startPhase = 'go';
        trackSimRef.current.lapRunning = true;
        trackSimRef.current.lapStartTime = now;
        audioRef.current?.playStartLightBeep(true);
      }
    }, lightsOutDelay);
    trackStartTimersRef.current.push(goId);
  }, [clearTrackStartTimers]);

  const beginTrackStartSequence = useCallback(
    (
      targetTrackId: TrackId,
      targetSessionMode: TrackSessionMode = trackSessionModeRef.current,
      targetLaps: RaceLapTarget = raceTotalLapsRef.current,
      targetGridSize: RaceGridSize = raceGridSizeRef.current,
      deferLightsCountdown: boolean = false
    ) => {
      clearTrackStartTimers();
      isHoldingRef.current = false;
      trackKeysRef.current = { left: false, right: false, brake: false };
      tiltInputRef.current.throttle = 0;
      tiltInputRef.current.brake = 0;
      const circuit = TRACK_CIRCUITS[targetTrackId];
      const n = circuit.samples.length;
      trackIdRef.current = targetTrackId;
      trackDataRef.current = circuit;
      trackSessionModeRef.current = targetSessionMode;
      raceTotalLapsRef.current = targetLaps;
      raceGridSizeRef.current = targetGridSize;
      const savedBest = bestLapsByTrackRef.current[targetTrackId];

      let startX = circuit.startSample.x;
      let startZ = circuit.startSample.z;
      let startHeading = circuit.startSample.heading;
      let startSampleIdx = 0;
      let playerGridSlot = 0;
      let crossedInitialStart = true;
      let initialProgress = 0;
      let spawnedAi: AiCarState[] = [];
      let playerShortCode = resolvePlayerActiveDriver(
        activeTeamRef.current,
        teamLiveriesRef.current[activeTeamRef.current.id],
        liveriesByTeamRef.current[activeTeamRef.current.id]
      ).shortCode;

      if (targetSessionMode === 'race') {
        const grid = createRandomizedRaceGrid(
          circuit,
          activeTeamRef.current.id,
          teamsRef.current,
          teamLiveriesRef.current,
          liveriesByTeamRef.current,
          targetGridSize
        );
        playerGridSlot = grid.playerGridSlot;
        playerShortCode = grid.playerDriverShortCode;
        startX = grid.playerStartPose.x;
        startZ = grid.playerStartPose.z;
        startHeading = grid.playerStartPose.heading;
        startSampleIdx = grid.playerStartPose.sampleIdx;
        crossedInitialStart = startSampleIdx < n * 0.5;
        initialProgress = grid.playerStartPose.initialProgress;
        spawnedAi = grid.aiCars;
      }

      playerDriverShortCodeRef.current = playerShortCode;
      aiCarsRef.current = spawnedAi;
      setAiCars(spawnedAi);

      trackPoseRef.current = {
        x: startX,
        z: startZ,
        heading: startHeading,
        bodyRoll: 0,
        steerAngleDeg: 0,
        wallRubFlash: 0,
        impactShake: 0,
      };
      collisionSparksRef.current = [];
      trackSimRef.current = {
        sampleIdx: startSampleIdx,
        steerInput: 0,
        gearMode: 'D',
        moveDir: 1,
        startPhase: 'countdown',
        startLightsLit: 0,
        lightsOutFired: false,
        lightsOutTime: 0,
        reactionMs: null,
        isOffTrack: false,
        inSlipstream: false,
        playerGridSlot,
        crossedInitialStart,
        passedMidLap: false,
        totalProgress: initialProgress,
        lapCount: 1,
        lapStartTime: 0,
        lapRunning: false,
        bestLapMs: savedBest,
        currentLapMs: 0,
        raceFinished: false,
        raceFinishPosition: null,
        raceTotalTimeMs: null,
      };
      telemetryRef.current.speed = 0;
      telemetryRef.current.gear = 0;
      telemetryRef.current.drsOpen = 0;
      telemetryRef.current.drsAvailable = false;
      telemetryRef.current.drsEnabled = false;
      drsEnabledRef.current = false;
      drsStudioAutoSuppressedRef.current = false;
      telemetryRef.current.isRacing = false;
      telemetryRef.current.isReversing = false;
      telemetryRef.current.isLaunchStaging = false;
      telemetryRef.current.brakingHeat = 0;
      telemetryRef.current.backfireFlash = 0;

      const initialStandings =
        targetSessionMode === 'race'
          ? computeRaceStandings({
              playerTeam: activeTeamRef.current,
              playerDriverShortCode: playerShortCode,
              playerPose: trackPoseRef.current,
              playerTotalProgress: initialProgress,
              playerFinished: false,
              playerFinishTimeMs: null,
              aiCars: spawnedAi,
            })
          : [];

      setTrackStartLightsLit(0);
      setTrackRunHud({
        active: true,
        trackId: targetTrackId,
        sessionMode: targetSessionMode,
        raceTotalLaps: targetLaps,
        raceGridSize: targetGridSize,
        camMode: trackCamModeRef.current,
        gearMode: 'D',
        startPhase: 'countdown',
        startLightsLit: 0,
        reactionMs: null,
        isOffTrack: false,
        inSlipstream: false,
        lapCount: 1,
        currentLapMs: 0,
        bestLapMs: savedBest,
        carX: startX,
        carZ: startZ,
        carHeading: startHeading,
        playerGridSlot,
        playerDriverShortCode: playerShortCode,
        standings: initialStandings,
        raceFinished: false,
        raceFinishPosition: null,
        raceTotalTimeMs: null,
      });

      if (!deferLightsCountdown) {
        armTrackStartLights();
      }
    },
    [clearTrackStartTimers, armTrackStartLights]
  );

  const handleTiltStatusChange = useCallback(
    (status: TiltPermissionStatus) => {
      setTiltPermission(status);
      if (status === 'denied') {
        showTiltToast('陀螺仪权限未开启：请在 Safari 地址栏/设置中允许动作与方向访问', 3600);
      } else if (status === 'unsupported') {
        showTiltToast('当前环境不支持陀螺仪（需 HTTPS 或手机浏览器），仍可使用屏幕踏板', 3400);
      } else if (status === 'no_sensor') {
        showTiltToast('未检测到陀螺仪传感器信号，请在手机横屏打开体验重力转向', 3200);
      }
    },
    [showTiltToast]
  );

  // MUST run synchronously inside user click callback when selecting 'tilt'
  const handleSelectControlMode = useCallback(
    (nextMode: TrackControlMode) => {
      trackControlModeRef.current = nextMode;
      setTrackControlMode(nextMode);
      saveControlMode(nextMode);
      audioRef.current?.unlock();

      if (nextMode === 'tilt') {
        // Synchronous iOS Safari DeviceOrientationEvent.requestPermission() inside click event
        void requestTiltPermissionFromUserGesture(
          tiltInputRef.current,
          handleTiltStatusChange
        );
      } else {
        tiltInputRef.current.throttle = 0;
        tiltInputRef.current.brake = 0;
        tiltInputRef.current.targetSteer = 0;
        tiltInputRef.current.steer = 0;
      }
    },
    [handleTiltStatusChange]
  );

  const handleConfirmControlModal = useCallback(() => {
    audioRef.current?.unlock();
    const finalizeStart = () => {
      controlPickerOpenRef.current = false;
      setControlPickerOpen(false);
      if (isPreRaceStagingRef.current) {
        isPreRaceStagingRef.current = false;
        setIsPreRaceStaging(false);
        if (trackRunActiveRef.current) {
          armTrackStartLights();
        }
      }
    };

    // If 'tilt' was pre-selected from localStorage on a fresh iOS Safari page load,
    // synchronously request permission inside this confirm button's click event before starting lights!
    if (
      trackControlModeRef.current === 'tilt' &&
      !tiltInputRef.current.listenerAttached
    ) {
      void requestTiltPermissionFromUserGesture(
        tiltInputRef.current,
        handleTiltStatusChange
      ).finally(finalizeStart);
      return;
    }

    finalizeStart();
  }, [armTrackStartLights, handleTiltStatusChange]);

  const handleOpenControlSwitcher = useCallback(() => {
    isPreRaceStagingRef.current = false;
    setIsPreRaceStaging(false);
    controlPickerOpenRef.current = true;
    setControlPickerOpen(true);
  }, []);

  const handleCalibrateTilt = useCallback(() => {
    calibrateTiltCenter(tiltInputRef.current);
    showTiltToast('✓ 方向盘中心已校准归零', 1600);
  }, [showTiltToast]);

  const handleToggleTiltInvert = useCallback(() => {
    const nextInv = toggleTiltDirection(tiltInputRef.current);
    setTiltInverted(nextInv);
    showTiltToast(nextInv ? '⇄ 已切换为反向转向' : '⇄ 已恢复默认转向方向', 1600);
  }, [showTiltToast]);

  const handleSetTiltPedal = useCallback(
    (pedal: 'throttle' | 'brake', active: boolean) => {
      if (active) {
        audioRef.current?.unlock();
      }
      if (pedal === 'throttle') {
        tiltInputRef.current.throttle = active ? 1 : 0;
      } else {
        tiltInputRef.current.brake = active ? 1 : 0;
      }
    },
    []
  );

  const handleStartTrackRun = useCallback(() => {
    clearLaunchTimers();
    autoSprintActiveRef.current = false;
    launchPhaseRef.current = 'idle';
    setLaunchState({
      phase: 'idle',
      litCount: 0,
      reactionMs: null,
      zeroTo200Ms: null,
    });
    setDrawerOpen(false);
    setPhotoMode(false);
    audioRef.current?.unlock();

    trackRunActiveRef.current = true;
    trackCamModeRef.current = 'chase';
    setTrackCamMode('chase');
    setTrackRunActive(true);
    isPreRaceStagingRef.current = true;
    setIsPreRaceStaging(true);
    controlPickerOpenRef.current = true;
    setControlPickerOpen(true);
    beginTrackStartSequence(
      trackIdRef.current,
      trackSessionModeRef.current,
      raceTotalLapsRef.current,
      raceGridSizeRef.current,
      true
    );
  }, [clearLaunchTimers, beginTrackStartSequence]);

  const handleSelectTrack = useCallback(
    (nextTrackId: TrackId) => {
      if (nextTrackId === trackIdRef.current && trackRunActiveRef.current) return;
      trackIdRef.current = nextTrackId;
      trackDataRef.current = TRACK_CIRCUITS[nextTrackId];
      setTrackId(nextTrackId);
      if (trackRunActiveRef.current) {
        audioRef.current?.unlock();
        beginTrackStartSequence(
          nextTrackId,
          trackSessionModeRef.current,
          raceTotalLapsRef.current,
          raceGridSizeRef.current,
          isPreRaceStagingRef.current
        );
      }
    },
    [beginTrackStartSequence]
  );

  const handleSelectSessionMode = useCallback(
    (nextMode: TrackSessionMode) => {
      if (nextMode === trackSessionModeRef.current && trackRunActiveRef.current) return;
      trackSessionModeRef.current = nextMode;
      setTrackSessionMode(nextMode);
      if (trackRunActiveRef.current) {
        audioRef.current?.unlock();
        beginTrackStartSequence(
          trackIdRef.current,
          nextMode,
          raceTotalLapsRef.current,
          raceGridSizeRef.current,
          isPreRaceStagingRef.current
        );
      }
    },
    [beginTrackStartSequence]
  );

  const handleSelectRaceGridSize = useCallback(
    (nextGridSize: RaceGridSize) => {
      if (nextGridSize === raceGridSizeRef.current && trackRunActiveRef.current) return;
      raceGridSizeRef.current = nextGridSize;
      setRaceGridSize(nextGridSize);
      if (trackRunActiveRef.current && trackSessionModeRef.current === 'race') {
        audioRef.current?.unlock();
        beginTrackStartSequence(
          trackIdRef.current,
          'race',
          raceTotalLapsRef.current,
          nextGridSize,
          isPreRaceStagingRef.current
        );
      }
    },
    [beginTrackStartSequence]
  );

  const handleSelectRaceLaps = useCallback(
    (nextLaps: RaceLapTarget) => {
      if (nextLaps === raceTotalLapsRef.current && trackRunActiveRef.current) return;
      raceTotalLapsRef.current = nextLaps;
      setRaceTotalLaps(nextLaps);
      if (trackRunActiveRef.current && trackSessionModeRef.current === 'race') {
        audioRef.current?.unlock();
        beginTrackStartSequence(
          trackIdRef.current,
          'race',
          nextLaps,
          raceGridSizeRef.current,
          isPreRaceStagingRef.current
        );
      }
    },
    [beginTrackStartSequence]
  );

  const handleRestartTrackRun = useCallback(() => {
    if (!trackRunActiveRef.current) return;
    audioRef.current?.unlock();
    isPreRaceStagingRef.current = false;
    setIsPreRaceStaging(false);
    controlPickerOpenRef.current = false;
    setControlPickerOpen(false);
    beginTrackStartSequence(
      trackIdRef.current,
      trackSessionModeRef.current,
      raceTotalLapsRef.current,
      raceGridSizeRef.current,
      false
    );
  }, [beginTrackStartSequence]);

  const handleExitTrackRun = useCallback(() => {
    clearTrackStartTimers();
    trackRunActiveRef.current = false;
    isPreRaceStagingRef.current = false;
    setIsPreRaceStaging(false);
    controlPickerOpenRef.current = false;
    setControlPickerOpen(false);
    isHoldingRef.current = false;
    trackKeysRef.current = { left: false, right: false, brake: false };
    tiltInputRef.current.throttle = 0;
    tiltInputRef.current.brake = 0;
    tiltInputRef.current.targetSteer = 0;
    tiltInputRef.current.steer = 0;
    telemetryRef.current.speed = 0;
    telemetryRef.current.gear = 0;
    telemetryRef.current.drsOpen = 0;
    telemetryRef.current.drsAvailable = false;
    telemetryRef.current.drsEnabled = false;
    drsEnabledRef.current = false;
    drsStudioAutoSuppressedRef.current = false;
    telemetryRef.current.isRacing = false;
    telemetryRef.current.isReversing = false;
    telemetryRef.current.brakingHeat = 0;
    telemetryRef.current.backfireFlash = 0;
    trackPoseRef.current = {
      x: 0,
      z: 0,
      heading: 0,
      bodyRoll: 0,
      steerAngleDeg: 0,
      wallRubFlash: 0,
      impactShake: 0,
    };
    collisionSparksRef.current = [];
    setTrackStartLightsLit(0);
    aiCarsRef.current = [];
    setAiCars([]);
    setTrackRunActive(false);
    setTrackRunHud((prev) => ({ ...prev, active: false }));
    setActivePreset('showroom');
    setPresetTrigger((n) => n + 1);
  }, [clearTrackStartTimers]);

  const handleToggleTrackCam = useCallback(() => {
    setTrackCamMode((prev) => {
      const next: TrackCameraMode = prev === 'chase' ? 'tcam' : 'chase';
      trackCamModeRef.current = next;
      return next;
    });
  }, []);

  const handleToggleTrackGearMode = useCallback(() => {
    if (!trackRunActiveRef.current) return;
    const sim = trackSimRef.current;
    const nextMode: TrackGearMode = sim.gearMode === 'D' ? 'R' : 'D';
    sim.gearMode = nextMode;
    if (nextMode === 'R') {
      drsEnabledRef.current = false;
      telemetryRef.current.drsEnabled = false;
    }
    if (telemetryRef.current.speed < 2) {
      sim.moveDir = nextMode === 'R' ? -1 : 1;
      telemetryRef.current.isReversing = nextMode === 'R';
      telemetryRef.current.gear = nextMode === 'R' ? -1 : 0;
    }
    setTrackRunHud((prev) => ({ ...prev, gearMode: nextMode }));
  }, []);

  const handleToggleDrs = useCallback(() => {
    if (mode !== 'detail') return;
    const tel = telemetryRef.current;
    if (tel.isLaunchStaging) return;

    if (trackRunActiveRef.current) {
      if (drsEnabledRef.current) {
        drsEnabledRef.current = false;
        tel.drsEnabled = false;
        return;
      }
      // On track: manual DRS available >= 200 km/h in forward D gear while on-track
      const activeMode = trackControlModeRef.current;
      const isBrakingOnTrack =
        trackKeysRef.current.brake ||
        (activeMode === 'gamepad' && gamepadInputRef.current.brake > 0.12) ||
        (activeMode === 'tilt' && tiltInputRef.current.brake > 0.12);
      const blockedOnTrack =
        trackSimRef.current.gearMode === 'R' ||
        trackSimRef.current.isOffTrack ||
        isBrakingOnTrack;
      if (!blockedOnTrack && tel.speed >= 200) {
        drsEnabledRef.current = true;
        tel.drsEnabled = true;
      }
      return;
    }

    // In Single-Car Studio / TRACK LAB:
    // - Auto-DRS opens during FULL THROTTLE >= 200 km/h (unless manually closed via D during that run)
    // - Manual D / HUD button / TRACK LAB switch freely toggles DRS at any speed (including 0 km/h!)
    const studioRacingHighSpeed =
      (isHoldingRef.current || autoSprintActiveRef.current) && tel.speed >= 200;
    const currentlyOpen =
      drsEnabledRef.current ||
      (studioRacingHighSpeed && !drsStudioAutoSuppressedRef.current);

    if (currentlyOpen) {
      drsEnabledRef.current = false;
      if (studioRacingHighSpeed) {
        drsStudioAutoSuppressedRef.current = true;
      }
      tel.drsEnabled = false;
    } else {
      drsStudioAutoSuppressedRef.current = false;
      if (!studioRacingHighSpeed) {
        drsEnabledRef.current = true;
      }
      tel.drsEnabled = true;
    }
  }, [mode]);

  const handleBackToCarousel = useCallback(() => {
    handleExitTrackRun();
    handleExitLaunchChallenge();
    handleRaceEnd();
    setPhotoMode(false);
    setDrawerOpen(false);
    setMode('carousel');
  }, [handleExitTrackRun, handleExitLaunchChallenge, handleRaceEnd]);

  // Keyboard shortcuts: ← / → in carousel, Enter to enter garage, Space to race in detail, ESC to back/close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (teamManagerOpenRef.current) return;
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';
      if (isInput) return;

      if (e.code === 'Escape') {
        if (trackRunActiveRef.current) {
          handleExitTrackRun();
        } else if (photoMode) {
          setPhotoMode(false);
        } else if (launchPhaseRef.current !== 'idle') {
          handleExitLaunchChallenge();
        } else if (drawerOpen) {
          setDrawerOpen(false);
        } else if (mode === 'detail') {
          handleBackToCarousel();
        }
        return;
      }

      if (trackRunActiveRef.current) {
        if (e.code === 'KeyG' && !e.repeat) {
          e.preventDefault();
          handleToggleTrackGearMode();
          return;
        }
        if (e.code === 'KeyR' && !e.repeat) {
          e.preventDefault();
          handleRestartTrackRun();
          return;
        }
        if (e.code === 'ArrowLeft') {
          e.preventDefault();
          trackKeysRef.current.left = true;
          return;
        }
        if (e.code === 'ArrowRight') {
          e.preventDefault();
          trackKeysRef.current.right = true;
          return;
        }
        if (e.code === 'ArrowDown' || e.code === 'KeyS') {
          e.preventDefault();
          trackKeysRef.current.brake = true;
          return;
        }
      }

      if (mode === 'detail' && e.code === 'KeyD' && !e.repeat) {
        e.preventDefault();
        handleToggleDrs();
        return;
      }

      if (mode === 'carousel') {
        if (e.code === 'ArrowLeft') {
          e.preventDefault();
          handleStepTeam(-1);
        } else if (e.code === 'ArrowRight') {
          e.preventDefault();
          handleStepTeam(1);
        } else if (e.code === 'Enter') {
          e.preventDefault();
          handleEnterDetail();
        }
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          handleRaceStart();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        handleRaceEnd();
      }
      if (e.code === 'ArrowLeft') {
        trackKeysRef.current.left = false;
      }
      if (e.code === 'ArrowRight') {
        trackKeysRef.current.right = false;
      }
      if (e.code === 'ArrowDown' || e.code === 'KeyS') {
        trackKeysRef.current.brake = false;
      }
    };
    const onBlur = () => {
      trackKeysRef.current = { left: false, right: false, brake: false };
      tiltInputRef.current.throttle = 0;
      tiltInputRef.current.brake = 0;
      handleRaceEnd();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    mode,
    photoMode,
    drawerOpen,
    handleRestartTrackRun,
    handleToggleTrackGearMode,
    handleToggleDrs,
    handleExitTrackRun,
    handleExitLaunchChallenge,
    handleStepTeam,
    handleEnterDetail,
    handleBackToCarousel,
    handleRaceStart,
    handleRaceEnd,
  ]);

  // 60fps F1 acceleration / 1-8 gearshift / DRS / brake glow / exhaust backfire physics loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let uiSyncAccum = 0;
    let prevRacing = false;
    let prevGear = 0;

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const tel = telemetryRef.current;
      const staging = tel.isLaunchStaging;
      const studioRacing = isHoldingRef.current || autoSprintActiveRef.current;
      const inTrackRun = trackRunActiveRef.current;
      const simTrack = trackSimRef.current;
      const gp = gamepadInputRef.current;
      const tilt = tiltInputRef.current;
      const activeCtrl = trackControlModeRef.current;
      const stagingModalLock =
        inTrackRun && isPreRaceStagingRef.current && controlPickerOpenRef.current;
      const perf = playerPerfRef.current;

      // Unified input channels across Keyboard / Gamepad (R2/L2) / Tilt + Multi-Touch Pedals (0..1)
      const kbThrottle = isHoldingRef.current ? 1 : 0;
      const kbBrake = trackKeysRef.current.brake ? 1 : 0;
      const externalThrottle =
        activeCtrl === 'tilt'
          ? tilt.throttle
          : activeCtrl === 'gamepad'
          ? gp.throttle
          : 0;
      const externalBrake =
        activeCtrl === 'tilt'
          ? tilt.brake
          : activeCtrl === 'gamepad'
          ? gp.brake
          : 0;
      const rawThrottleAmount = stagingModalLock
        ? 0
        : inTrackRun
        ? Math.max(kbThrottle, externalThrottle)
        : studioRacing
        ? 1
        : 0;
      const brakeAmount = stagingModalLock
        ? 0
        : inTrackRun
        ? Math.max(kbBrake, externalBrake)
        : 0;
      // Trail-braking overlap: progressive L2 braking smoothly attenuates drive torque so heavy braking wins cleanly
      const throttleAmount =
        inTrackRun && brakeAmount > 0
          ? rawThrottleAmount * Math.max(0, 1 - brakeAmount * 1.35)
          : rawThrottleAmount;
      const maxBrakeDecel = 216 + perf.carNorm * 11 + perf.skillNorm * 10;
      const brakeDecel = inTrackRun
        ? maxBrakeDecel * Math.pow(brakeAmount, 1.12)
        : 0;
      const racing = inTrackRun ? throttleAmount > 0.015 : studioRacing;
      const backfireRacingActive = inTrackRun
        ? throttleAmount > 0.35
        : studioRacing;

      const targetDir: 1 | -1 = inTrackRun && simTrack.gearMode === 'R' ? -1 : 1;

      if (inTrackRun && simTrack.moveDir !== targetDir && tel.speed <= 0.6) {
        simTrack.moveDir = targetDir;
        tel.speed = 0;
      }
      const needsDirectionStop =
        inTrackRun && simTrack.moveDir !== targetDir && tel.speed > 0.6;

      if (staging) {
        // Stationary clutch-staged revving on the starting grid (~11,500 RPM)
        tel.speed = 0;
        tel.gear = 1;
        tel.throttle = Math.min(0.82, tel.throttle + dt * 4.5);
        tel.rpm = 11400 + Math.sin(now * 0.06) * 320;
        tel.drsOpen = 0;
        tel.isRacing = false;
        tel.isReversing = false;
        tel.brakingHeat = Math.max(0, tel.brakingHeat - dt * 1.2);
        tel.backfireFlash = Math.max(0, tel.backfireFlash - dt * 5.5);
      } else if (needsDirectionStop) {
        // Smoothly brake to a full stop before switching direction (no harsh teleport/snap)
        tel.throttle = 0;
        const stopDecel = 240 + tel.speed * 0.95;
        tel.speed = Math.max(0, tel.speed - stopDecel * dt);
        tel.brakingHeat = Math.min(0.9, tel.brakingHeat + dt * 3.0);
        tel.backfireFlash = Math.max(0, tel.backfireFlash - dt * 6.0);
        tel.isRacing = false;
        tel.isReversing = simTrack.moveDir === -1 && tel.speed > 0.2;
        if (tel.speed <= 0.6) {
          tel.speed = 0;
          simTrack.moveDir = targetDir;
        }
        tel.gear = simTrack.gearMode === 'R' ? -1 : computeGearAndRpm(tel.speed, false).gear;
        tel.rpm = 4200 + (tel.speed / 120) * 5200;
      } else if (racing) {
        const offTrackPenalty = inTrackRun && simTrack.isOffTrack;
        if (inTrackRun && simTrack.gearMode === 'R') {
          // Reverse gear (R): linear throttle scales reverse acceleration & target speed up to 100 km/h (45 km/h off-track)
          const fullRevMax = offTrackPenalty ? 45 : 100;
          const isFullRev = throttleAmount >= 0.985 && brakeAmount < 0.02;
          const targetRevSpeed = isFullRev
            ? fullRevMax
            : fullRevMax * Math.pow(throttleAmount, 0.85);
          const desiredRevThrottle = offTrackPenalty
            ? Math.min(0.35, throttleAmount)
            : throttleAmount;
          tel.throttle += (desiredRevThrottle - tel.throttle) * Math.min(1, dt * 8.0);

          if (tel.speed > fullRevMax) {
            tel.speed = Math.max(fullRevMax, tel.speed - (95 + tel.speed * 0.8) * dt);
          } else if (tel.speed > targetRevSpeed) {
            const bleed = (28 + (tel.speed - targetRevSpeed) * 1.15) * Math.max(0.15, 1 - throttleAmount);
            tel.speed = Math.max(targetRevSpeed, tel.speed - bleed * dt);
          } else {
            const revRatio = tel.speed / 100;
            const approach = isFullRev
              ? 1
              : 0.22 +
                0.78 *
                  Math.min(
                    1,
                    (targetRevSpeed - tel.speed) / Math.max(6, targetRevSpeed * 0.18)
                  );
            const revAccel =
              (54 * (1 - revRatio * 0.65) + 12) * tel.throttle * approach;
            tel.speed = Math.min(targetRevSpeed, tel.speed + revAccel * dt);
          }
          if (brakeDecel > 0) {
            tel.speed = Math.max(0, tel.speed - brakeDecel * dt);
          }
          tel.gear = -1;
          tel.rpm = 4600 + (tel.speed / 100) * 7000 * (0.65 + 0.35 * throttleAmount);
          tel.isRacing = true;
          tel.isReversing = tel.speed > 0.2;
          if (brakeAmount > 0.05 && tel.speed > 20) {
            tel.brakingHeat += (brakeAmount - tel.brakingHeat) * Math.min(1, dt * 4.5);
          } else {
            tel.brakingHeat = Math.max(0, tel.brakingHeat - dt * 0.85);
          }
          tel.backfireFlash = Math.max(0, tel.backfireFlash - dt * 6.0);
        } else if (offTrackPenalty) {
          // Off-track gravel/run-off penalty (75 km/h cap, scaled smoothly by partial R2 throttle)
          const fullOffCap = 75;
          const isFullOff = throttleAmount >= 0.985 && brakeAmount < 0.02;
          const targetOffCap = isFullOff
            ? fullOffCap
            : fullOffCap * Math.pow(throttleAmount, 0.85);
          const desiredOffThrottle = Math.min(0.65, 0.65 * throttleAmount);
          tel.throttle += (desiredOffThrottle - tel.throttle) * Math.min(1, dt * 7.5);

          if (tel.speed > fullOffCap) {
            const offTrackDrag = 95 + tel.speed * 0.85;
            tel.speed = Math.max(fullOffCap, tel.speed - offTrackDrag * dt);
          } else if (tel.speed > targetOffCap) {
            const offBleed = (55 + tel.speed * 0.45) * Math.max(0.2, 1 - throttleAmount * 0.6);
            tel.speed = Math.max(targetOffCap, tel.speed - offBleed * dt);
          } else {
            const limpAccel = (32 * (1 - tel.speed / 95) + 8) * tel.throttle;
            tel.speed = Math.min(targetOffCap, tel.speed + limpAccel * dt);
          }
          if (brakeDecel > 0) {
            tel.speed = Math.max(0, tel.speed - brakeDecel * dt);
          }
          const { gear, rpm } = computeGearAndRpm(tel.speed, true);
          tel.gear = gear;
          tel.rpm = rpm;
          tel.isRacing = true;
          tel.isReversing = false;
          tel.brakingHeat = Math.max(0, tel.brakingHeat - dt * 0.6);
          tel.backfireFlash = Math.max(0, tel.backfireFlash - dt * 6.0);
        } else {
          const isFullThrottle =
            !inTrackRun || (throttleAmount >= 0.95 && brakeAmount < 0.02);
          if (isFullThrottle) {
            tel.throttle = Math.min(1, tel.throttle + dt * 14.0);
          } else {
            tel.throttle += (throttleAmount - tel.throttle) * Math.min(1, dt * 11.0);
          }
          const studioAutoDrs =
            !inTrackRun && tel.speed >= 200 && !drsStudioAutoSuppressedRef.current;
          const drsActive =
            (drsEnabledRef.current || studioAutoDrs) && tel.speed >= 200;
          const slipstreamBonus =
            inTrackRun && trackSessionModeRef.current === 'race' && simTrack.inSlipstream;
          const baseMaxSpeed = drsActive ? perf.drsMaxKmh : perf.nonDrsMaxKmh;
          const fullMaxSpeed =
            baseMaxSpeed + (slipstreamBonus ? perf.slipstreamBonusKmh : 0);
          const targetCruiseSpeed = isFullThrottle
            ? fullMaxSpeed
            : fullMaxSpeed * Math.pow(throttleAmount, 0.86);

          // Shared getCarPerformance F1 acceleration, top speed & DRS curve (identical to AI for matching carSpeed/driverSkill);
          // partial R2 trigger smoothly modulates both acceleration rate and target cruising speed
          if (
            !drsActive &&
            !slipstreamBonus &&
            tel.speed > perf.nonDrsMaxKmh &&
            isFullThrottle
          ) {
            // Aero drag smoothly bleeds speed back toward team's non-DRS top speed after closing DRS
            tel.speed = Math.max(
              perf.nonDrsMaxKmh,
              tel.speed - (tel.speed - perf.nonDrsMaxKmh) * dt * 1.45 - 4 * dt
            );
          } else if (tel.speed > targetCruiseSpeed) {
            // Eased off R2 partially (e.g. 100% -> 45%): smooth aero/engine coasting toward targetCruiseSpeed
            const speedNorm = tel.speed / 336;
            const fullCoastDecel = 14 + 38 * speedNorm + 115 * speedNorm * speedNorm;
            const liftFactor = Math.max(0.14, 1 - throttleAmount);
            tel.speed = Math.max(
              targetCruiseSpeed,
              tel.speed - fullCoastDecel * liftFactor * dt
            );
          } else {
            const baseAccel = computeCarStraightAccel(perf, tel.speed, drsActive);
            const playerCornerLoad =
              inTrackRun && simTrack.moveDir === 1
                ? Math.min(
                    1,
                    Math.max(0, (Math.abs(simTrack.steerInput) - 0.38) / 0.62)
                  ) *
                  Math.min(1, tel.speed / 145) *
                  0.55
                : 0;
            const exitTractionMul = computeCornerExitTractionMul(
              perf,
              playerCornerLoad
            );
            const effectiveScale = isFullThrottle ? tel.throttle : throttleAmount;
            const cruiseApproach = isFullThrottle
              ? 1
              : 0.2 +
                0.8 *
                  Math.min(
                    1,
                    (targetCruiseSpeed - tel.speed) /
                      Math.max(12, targetCruiseSpeed * 0.16)
                  );
            let accel =
              baseAccel * exitTractionMul * effectiveScale * cruiseApproach;
            if (slipstreamBonus) {
              accel *= perf.slipstreamAccelMul;
            }
            tel.speed = Math.min(targetCruiseSpeed, tel.speed + accel * dt);
          }

          if (brakeDecel > 0) {
            tel.speed = Math.max(0, tel.speed - brakeDecel * dt);
          }

          // Record 0-200 km/h sprint time during Lights Out Launch Challenge
          if (
            autoSprintActiveRef.current &&
            !zeroTo200RecordedRef.current &&
            tel.speed >= 200
          ) {
            zeroTo200RecordedRef.current = true;
            const zeroTo200Ms = Math.round(now - launchStartTimeRef.current);
            setLaunchState((prev) => ({ ...prev, zeroTo200Ms }));
          }

          const { gear, rpm } = computeGearAndRpm(tel.speed, true);
          tel.gear = gear;
          const jitter =
            tel.speed > perf.drsMaxKmh - 6 ? Math.sin(now * 0.05) * 180 : 0;
          const partialRpmTrim = isFullThrottle ? 0 : (1 - throttleAmount) * 650;
          tel.rpm = Math.max(4300, rpm - partialRpmTrim + jitter);
          tel.isRacing = true;
          tel.isReversing = false;

          // Cool brake discs while accelerating, or warm proportionally during light L2 trail-braking
          if (brakeAmount > 0.05 && tel.speed > 25) {
            tel.brakingHeat += (brakeAmount - tel.brakingHeat) * Math.min(1, dt * 4.5);
          } else {
            tel.brakingHeat = Math.max(0, tel.brakingHeat - dt * 0.85);
          }
          tel.backfireFlash = Math.max(0, tel.backfireFlash - dt * 6.0);
        }
      } else {
        tel.throttle = Math.max(0, tel.throttle - dt * 5.2);
        // Realistic F1 aerodynamic drag (v^2) + engine braking coasting (~5.2s from 336 -> 0 km/h)
        // Plus linear L2 / S / ArrowDown braking (light tap trims speed & settles nose; full stomp stops at ~235 km/h/s)
        const speedNorm = tel.speed / 336;
        const offTrackCoastDrag =
          inTrackRun && simTrack.isOffTrack
            ? 85 + tel.speed * 0.6
            : 0;
        const decel =
          14 + 38 * speedNorm + 115 * speedNorm * speedNorm + brakeDecel + offTrackCoastDrag;
        tel.speed = Math.max(0, tel.speed - decel * dt);

        const inReverseMode = inTrackRun && simTrack.gearMode === 'R';
        const computed = computeGearAndRpm(tel.speed, false);
        const gear = inReverseMode ? -1 : computed.gear;
        const rpm = inReverseMode ? 4200 + (tel.speed / 100) * 5800 : computed.rpm;

        // Trigger brief blue-purple exhaust backfire on high-speed throttle lift-off OR downshifts
        if (
          !inReverseMode &&
          ((prevRacing && tel.speed > 95) ||
            (gear > 0 && gear < prevGear && tel.speed > 55))
        ) {
          tel.backfireFlash = 1.0;
        } else {
          tel.backfireFlash = Math.max(0, tel.backfireFlash - dt * 5.8);
        }

        // Orange-red brake disc thermal glow proportional to linear brakeAmount & high-speed decel
        if (tel.speed > 80 || (brakeAmount > 0.05 && tel.speed > 25)) {
          const passiveHeat = Math.min(0.85, Math.max(0, (tel.speed - 70) / 240));
          const targetHeat =
            brakeAmount > 0.05
              ? Math.min(1.0, Math.max(brakeAmount, passiveHeat))
              : passiveHeat;
          tel.brakingHeat += (targetHeat - tel.brakingHeat) * Math.min(1, dt * 4.5);
        } else {
          tel.brakingHeat = Math.max(0, tel.brakingHeat - dt * 0.45);
        }

        tel.gear = gear;
        tel.rpm = rpm;
        tel.isRacing = false;
        tel.isReversing = inTrackRun && simTrack.moveDir === -1 && tel.speed > 0.2;
      }

      // Unified DRS System:
      // - In Showroom FULL THROTTLE (!inTrackRun): auto-deploys >= 200 km/h & closes on lift-off, while D / TRACK LAB still freely toggles DRS at any speed (including 0 km/h)
      // - In Track Run / Race Mode (inTrackRun): standby >= 200 km/h; opens on D / R1 / A and stays open until braking (>12%), < 175 km/h, reverse, or off-track
      if (staging) {
        drsEnabledRef.current = false;
        drsStudioAutoSuppressedRef.current = false;
        tel.drsAvailable = false;
        tel.drsEnabled = false;
      } else if (inTrackRun) {
        drsStudioAutoSuppressedRef.current = false;
        const isBrakingForDrs = brakeAmount > 0.12;
        const trackEligibleToOpen =
          tel.speed >= 200 &&
          simTrack.gearMode === 'D' &&
          !simTrack.isOffTrack &&
          !isBrakingForDrs;
        const trackEligibleToStayOpen =
          tel.speed >= 175 &&
          simTrack.gearMode === 'D' &&
          !simTrack.isOffTrack &&
          !isBrakingForDrs;
        if (drsEnabledRef.current && !trackEligibleToStayOpen) {
          drsEnabledRef.current = false;
        }
        tel.drsAvailable = trackEligibleToOpen;
        tel.drsEnabled = drsEnabledRef.current;
      } else {
        if (!studioRacing || tel.speed < 175) {
          drsStudioAutoSuppressedRef.current = false;
        }
        const studioAutoOpen =
          studioRacing && tel.speed >= 200 && !drsStudioAutoSuppressedRef.current;
        const studioDrsOpen = drsEnabledRef.current || studioAutoOpen;
        tel.drsAvailable = studioDrsOpen || tel.speed >= 200;
        tel.drsEnabled = studioDrsOpen;
      }
      const targetDrsFlap = tel.drsEnabled ? 1 : 0;
      tel.drsOpen += (targetDrsFlap - tel.drsOpen) * Math.min(1, dt * 10);

      // TRACK RUN 3D circuit driving physics: full grip (zero lateral slip), snappy steering,
      // gentle Track Assist, corner-entry overspeed protection, and soft-slide invisible air walls
      if (trackRunActiveRef.current) {
        const keys = trackKeysRef.current;
        const sim = trackSimRef.current;
        const pose = trackPoseRef.current;
        const activeCircuit = trackDataRef.current;
        const activeTrackId = activeCircuit.id;
        const samples = activeCircuit.samples;
        const n = samples.length;

        const kbSteer = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
        const externalAnalogSteer =
          activeCtrl === 'tilt'
            ? tilt.steer
            : activeCtrl === 'gamepad'
            ? gp.steer
            : 0;
        const usingAnalogSteer =
          kbSteer === 0 &&
          (activeCtrl === 'tilt' || Math.abs(externalAnalogSteer) > 0);
        const targetSteer = kbSteer !== 0 ? kbSteer : externalAnalogSteer;
        const speedRatio = Math.min(1, tel.speed / 336);

        // Forza Horizon-inspired speed-dependent steering damping:
        // Low-speed hairpins stay snappy (18), 300+ km/h straights smoothly damp micro thumb jitter (~9.2),
        // while self-centering back toward 0 stays crisp (16.5) to prevent high-speed weaving ("不画龙").
        const isReturningToCenter = Math.abs(targetSteer) < Math.abs(sim.steerInput);
        const steerFilterRate = usingAnalogSteer
          ? isReturningToCenter
            ? 16.5
            : 17.8 - 8.6 * Math.pow(speedRatio, 1.15)
          : 18;
        // Low-to-medium speed hairpin rotation authority boost (< 160 km/h):
        // Delivers +32% sharper yaw rate / smaller turning radius in tight hairpins (e.g. Shanghai T1–T3, T6, T14)
        // while smoothly tapering back to 1.00x by 210 km/h so 220+ km/h straights retain identical rock-steady damping.
        const hairpinFadeT = Math.min(1, Math.max(0, (tel.speed - 115) / 95));
        const hairpinSmooth = hairpinFadeT * hairpinFadeT * (3 - 2 * hairpinFadeT);
        const lowSpeedTurnBoost = 1 + 0.32 * (1 - hairpinSmooth);

        sim.steerInput += (targetSteer - sim.steerInput) * Math.min(1, dt * steerFilterRate);
        pose.steerAngleDeg =
          sim.steerInput * (25 * (1 + (lowSpeedTurnBoost - 1) * 0.75));

        // Speed-adaptive Pure Pursuit lookahead point (26m..50m ahead on centerline) — directional assist only, never overrides player speed
        const avgSegLen = Math.max(1, activeCircuit.totalLength / n);
        const lookaheadMeters = 26 + speedRatio * 24;
        const lookaheadSteps = Math.max(6, Math.round(lookaheadMeters / avgSegLen));
        const targetPt = samples[(sim.sampleIdx + lookaheadSteps) % n];

        const speedMs = tel.speed / 3.6;
        if (speedMs > 0.25) {
          // Subtle trail-braking front-axle bite: light L2 braking settles the nose into corner entry
          const trailBrakeGrip = 1 + brakeAmount * (1 - brakeAmount * 0.55) * 0.14;
          const highSpeedSteerCurve = usingAnalogSteer
            ? 3.45 - 2.28 * Math.pow(speedRatio, 1.18)
            : 3.45 - 2.15 * Math.pow(speedRatio, 1.25);
          const rawTurnRate =
            highSpeedSteerCurve *
            lowSpeedTurnBoost *
            trailBrakeGrip *
            Math.min(1, speedMs / 4.0);

          if (sim.moveDir === 1) {
            // Unified F1 mechanical + aerodynamic lateral grip ceiling from getCarPerformance(carSpeed, driverSkill),
            // augmented by lowSpeedTurnBoost (+32% at <=115 km/h, +26% at 140 km/h, 0% at >=210 km/h) so slowing down
            // for tight 1st/2nd/3rd-gear hairpins lets the nose bite sharply into the apex.
            const maxLatAccelMs2 = computeCarLateralGripMs2(
              perf,
              tel.speed,
              trailBrakeGrip
            );
            const gripMaxTurnRate =
              (maxLatAccelMs2 * lowSpeedTurnBoost) / Math.max(4.2, speedMs);

            const absSteer = Math.abs(sim.steerInput);
            const demandedTurnRate = absSteer * rawTurnRate;
            const effectiveTurnRate = Math.min(demandedTurnRate, gripMaxTurnRate);
            pose.heading += Math.sign(sim.steerInput) * effectiveTurnRate * dt;

            // Gentle extreme-understeer scrub: strictly 0 during normal cornering (|steerInput| <= 0.65, speed <= 115,
            // or demanded/grip <= 2.3), applying only a soft <=6.8 km/h/s trim when throwing heavy lock way past grip limit
            if (absSteer > 0.65 && tel.speed > 115) {
              const understeerOverload = Math.max(
                0,
                demandedTurnRate / Math.max(0.1, gripMaxTurnRate) - 2.3
              );
              if (understeerOverload > 0) {
                const steerBlend = Math.min(1, (absSteer - 0.65) / 0.35);
                const cornerScrubDecel =
                  Math.min(0.8, understeerOverload) * 8.5 * steerBlend;
                tel.speed = Math.max(115, tel.speed - cornerScrubDecel * dt);

                // Subtle front-tyre scrub haptic tick on gamepad when genuinely overloading front tyres at high speed
                if (
                  understeerOverload > 0.22 &&
                  tel.speed > 125 &&
                  now - lastKerbRumbleTimeRef.current > 165
                ) {
                  lastKerbRumbleTimeRef.current = now;
                  const uMag = Math.min(1, understeerOverload * 0.9);
                  queueGamepadRumble(gp, 45, 0.03 * uMag, 0.12 * uMag);
                }
              }
            }
          } else {
            pose.heading += sim.steerInput * rawTurnRate * sim.moveDir * dt;
          }

          // Subtle Pure Pursuit micro-stabilization (~25% weight, capped angle, forward only):
          // Gently steadies slight straight-line drift when not steering, but NEVER turns corners for the player.
          if (Math.abs(targetSteer) < 0.015 && sim.moveDir === 1) {
            const dx = targetPt.x - pose.x;
            const dz = targetPt.z - pose.z;
            if (dx * dx + dz * dz > 1.0) {
              const desiredHeading = Math.atan2(dx, dz);
              let angleDiff = desiredHeading - pose.heading;
              while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
              while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
              const clampedDiff = Math.max(-0.28, Math.min(0.28, angleDiff));
              pose.heading += clampedDiff * Math.min(1, dt * 0.72);
            }
          }
        }

        // Subtle lateral cornering body roll + light gravel vibration when off-track
        const offTrackRumble =
          sim.isOffTrack && tel.speed > 8
            ? Math.sin(now * 0.055) * 0.018 * Math.min(1, tel.speed / 80)
            : 0;
        const targetRoll =
          -sim.steerInput * sim.moveDir * Math.min(1, tel.speed / 240) * 0.028 + offTrackRumble;
        pose.bodyRoll += (targetRoll - pose.bodyRoll) * Math.min(1, dt * 11);

        // Zero lateral slip: velocity is 100% locked to car heading (forward or reverse)
        pose.x += Math.sin(pose.heading) * speedMs * sim.moveDir * dt;
        pose.z += Math.cos(pose.heading) * speedMs * sim.moveDir * dt;

        // Soft-Slide Invisible Air-Wall: strictly uses local progress window around currentTrackIdx
        const prevSampleIdx = sim.sampleIdx;
        const closest = findClosestTrackSample(
          samples,
          pose.x,
          pose.z,
          prevSampleIdx,
          sim.moveDir === -1
        );
        sim.sampleIdx = closest.index;

        // Off-Track detection: strictly outside the two glowing track limit lines
        sim.isOffTrack = Math.abs(closest.lateralOffset) > TRACK_HALF_WIDTH;

        if (Math.abs(closest.lateralOffset) > TRACK_WALL_LIMIT) {
          const wallSign = Math.sign(closest.lateralOffset);
          const clampedLat = wallSign * (TRACK_WALL_LIMIT - 0.08);
          pose.x = closest.sample.x + closest.sample.nx * clampedLat;
          pose.z = closest.sample.z + closest.sample.nz * clampedLat;

          // Only guide heading along track tangent if player isn't actively steering away from the wall
          const steeringAwayFromWall = wallSign * targetSteer > 0;
          if (!steeringAwayFromWall) {
            let angleDiff = closest.sample.heading - pose.heading;
            while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
            while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
            pose.heading += angleDiff * Math.min(1, dt * 10.0);
          }

          // Gentle wall-rub speed scrub + trigger subtle barrier opacity pulse + light rumble
          tel.speed = Math.max(0, tel.speed * (1 - dt * 0.65));
          pose.wallRubFlash = 1.0;
          if (tel.speed > 20 && now - lastKerbRumbleTimeRef.current > 130) {
            lastKerbRumbleTimeRef.current = now;
            const mag = Math.min(1, tel.speed / 180);
            queueGamepadRumble(gp, 75, 0.22 * mag, 0.38 * mag);
          }
        } else {
          pose.wallRubFlash = Math.max(0, pose.wallRubFlash - dt * 4.5);
          // Subtle kerb / off-track rumble tick (Safari-safe via playSafeGamepadRumble)
          if (sim.isOffTrack && tel.speed > 28 && now - lastKerbRumbleTimeRef.current > 140) {
            lastKerbRumbleTimeRef.current = now;
            const kMag = Math.min(1, tel.speed / 140);
            queueGamepadRumble(gp, 55, 0.05 * kMag, 0.18 * kMag);
          }
        }

        // Detect Jump Start (moving off grid before 5 gantry lights go out) OR record Reaction Time after Lights Out
        if (sim.startPhase === 'countdown' && tel.speed > 4) {
          sim.startPhase = 'jump_start';
          sim.lapRunning = true;
          sim.lapStartTime = now;
        } else if (
          sim.startPhase === 'go' &&
          sim.reactionMs === null &&
          (racing || tel.speed > 2)
        ) {
          sim.reactionMs = Math.max(1, Math.round(now - sim.lightsOutTime));
        }

        // Start & update lap timer + continuous race progress (forward crossings only)
        if (sim.sampleIdx > n * 0.35 && sim.sampleIdx < n * 0.72) {
          sim.passedMidLap = true;
        }
        if (sim.lapRunning) {
          if (sim.moveDir === 1 && prevSampleIdx > n * 0.82 && sim.sampleIdx < n * 0.18) {
            if (!sim.crossedInitialStart) {
              // First Start/Finish crossing right after launching from P1..P12 grid (still Lap 1)
              sim.crossedInitialStart = true;
            } else if (sim.passedMidLap) {
              const finishedMs = now - sim.lapStartTime;
              sim.passedMidLap = false;
              if (finishedMs > 8000) {
                if (sim.bestLapMs === null || finishedMs < sim.bestLapMs) {
                  sim.bestLapMs = finishedMs;
                  bestLapsByTrackRef.current[activeTrackId] = finishedMs;
                }
                if (
                  trackSessionModeRef.current === 'race' &&
                  !sim.raceFinished &&
                  sim.lapCount >= raceTotalLapsRef.current
                ) {
                  sim.raceFinished = true;
                  sim.raceTotalTimeMs = now - (sim.lightsOutTime || sim.lapStartTime);
                  const finalStandings = computeRaceStandings({
                    playerTeam: activeTeamRef.current,
                    playerDriverShortCode: playerDriverShortCodeRef.current,
                    playerPose: pose,
                    playerTotalProgress: sim.lapCount + sim.sampleIdx / n,
                    playerFinished: true,
                    playerFinishTimeMs: sim.raceTotalTimeMs,
                    aiCars: aiCarsRef.current,
                  });
                  sim.raceFinishPosition =
                    finalStandings.find((s) => s.isPlayer)?.position ?? 1;
                } else {
                  sim.lapCount += 1;
                }
                sim.lapStartTime = now;
              }
            }
          }
          sim.currentLapMs = now - sim.lapStartTime;
        }

        // Continuous player race progress for accurate live P1..P12 standings
        sim.totalProgress =
          !sim.crossedInitialStart && sim.sampleIdx > n * 0.5
            ? (sim.sampleIdx - n) / n
            : (sim.lapCount - 1) + sim.sampleIdx / n;

        // Rapid ~0.1s decay of collision camera micro-shake
        pose.impactShake = Math.max(0, pose.impactShake - dt * 10.5);

        // 12-Car Race Mode: step 11 AI cars, radar overtaking, 3-pass OBB separation, and slipstream
        if (trackSessionModeRef.current === 'race' && aiCarsRef.current.length > 0) {
          const raceStep = stepAiCarsAndCollisions({
            dt,
            now,
            circuit: activeCircuit,
            lightsOutFired: sim.lightsOutFired,
            lightsOutTime: sim.lightsOutTime,
            raceTotalLaps: raceTotalLapsRef.current,
            playerPose: pose,
            playerSampleIdx: sim.sampleIdx,
            playerLateralOffset: closest.lateralOffset,
            playerSpeed: tel.speed,
            playerMoveDir: sim.moveDir,
            playerTel: tel,
            aiCars: aiCarsRef.current,
          });
          sim.inSlipstream = raceStep.inSlipstream;

          // Trigger brief muffled impact thud + ~0.1s camera micro-shake + dual-rumble haptics on player contact
          if (
            raceStep.playerImpactIntensity > 0 &&
            now - lastCollisionFeedbackTimeRef.current > 115
          ) {
            lastCollisionFeedbackTimeRef.current = now;
            pose.impactShake = Math.min(1, 0.45 + raceStep.playerImpactIntensity * 0.55);
            audioRef.current?.playCollisionThud(raceStep.playerImpactIntensity);
            queueGamepadRumble(
              gp,
              110,
              Math.min(0.85, 0.24 + raceStep.playerImpactIntensity * 0.58),
              Math.min(1, 0.34 + raceStep.playerImpactIntensity * 0.65)
            );
          }

          // Queue throttled orange-white contact sparks at OBB collision point
          if (
            raceStep.sparkBursts.length > 0 &&
            now - lastSparkEmitTimeRef.current > 80 &&
            collisionSparksRef.current.length < 12
          ) {
            lastSparkEmitTimeRef.current = now;
            collisionSparksRef.current.push(...raceStep.sparkBursts);
          }
        } else {
          sim.inSlipstream = false;
        }
      }

      prevRacing = backfireRacingActive;
      prevGear = tel.gear;

      audioRef.current?.update(tel.rpm, tel.speed, tel.throttle, tel.gear);

      uiSyncAccum += dt;
      if (uiSyncAccum >= 0.032) {
        uiSyncAccum = 0;
        setHudTelemetry({ ...tel });
        if (trackRunActiveRef.current) {
          const sim = trackSimRef.current;
          const pose = trackPoseRef.current;
          const isRace = trackSessionModeRef.current === 'race';
          const liveStandings = isRace
            ? computeRaceStandings({
                playerTeam: activeTeamRef.current,
                playerDriverShortCode: playerDriverShortCodeRef.current,
                playerPose: pose,
                playerTotalProgress: sim.totalProgress,
                playerFinished: sim.raceFinished,
                playerFinishTimeMs: sim.raceTotalTimeMs,
                aiCars: aiCarsRef.current,
              })
            : [];
          setTrackRunHud({
            active: true,
            trackId: trackIdRef.current,
            sessionMode: trackSessionModeRef.current,
            raceTotalLaps: raceTotalLapsRef.current,
            raceGridSize: raceGridSizeRef.current,
            camMode: trackCamModeRef.current,
            gearMode: sim.gearMode,
            startPhase: sim.startPhase,
            startLightsLit: sim.startLightsLit,
            reactionMs: sim.reactionMs,
            isOffTrack: sim.isOffTrack,
            inSlipstream: sim.inSlipstream,
            lapCount: sim.lapCount,
            currentLapMs: sim.currentLapMs,
            bestLapMs: sim.bestLapMs,
            carX: pose.x,
            carZ: pose.z,
            carHeading: pose.heading,
            playerGridSlot: sim.playerGridSlot,
            playerDriverShortCode: playerDriverShortCodeRef.current,
            standings: liveStandings,
            raceFinished: sim.raceFinished,
            raceFinishPosition: sim.raceFinishPosition,
            raceTotalTimeMs: sim.raceTotalTimeMs,
          });
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Upload custom 1024x1024 livery file ONLY for the currently active team & persist to IndexedDB
  const handleUploadFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith('image/')) return;
      const teamId = activeTeam.id;
      const baseFilename = file.name.replace(/\.[^/.]+$/, '');
      const applyUploadedUrl = (resolvedUrl: string) => {
        const newItem: LiveryItem = {
          id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          teamId,
          url: resolvedUrl,
          name: baseFilename || '自定义涂装',
          filename: file.name,
          driverId: null,
          isCustom: true,
        };
        setLiveriesByTeam((prev) => ({
          ...prev,
          [teamId]: [...(prev[teamId] ?? []), newItem],
        }));
        setTeamLiveries((prev) => ({
          ...prev,
          [teamId]: {
            ...(prev[teamId] ?? { url: null, name: '', finish: 'gloss' }),
            liveryId: newItem.id,
            url: resolvedUrl,
            name: newItem.name,
            driverId: null,
          },
        }));
      };

      try {
        const dataUrl = await fileToOptimizedDataUrl(file);
        applyUploadedUrl(dataUrl);
      } catch {
        const reader = new FileReader();
        reader.onload = () => applyUploadedUrl(String(reader.result));
        reader.readAsDataURL(file);
      }
    },
    [activeTeam.id]
  );

  const handleSelectLiveryItem = useCallback(
    (item: LiveryItem) => {
      const teamId = activeTeam.id;
      setTeamLiveries((prev) => ({
        ...prev,
        [teamId]: {
          ...(prev[teamId] ?? { url: null, name: '', finish: 'gloss' }),
          liveryId: item.id,
          url: item.url,
          name: item.name,
          driverId: item.driverId ?? null,
        },
      }));
    },
    [activeTeam.id]
  );

  const handleSelectLiveryPreset = useCallback(
    (url: string | null, name: string) => {
      const teamId = activeTeam.id;
      setTeamLiveries((prev) => ({
        ...prev,
        [teamId]: {
          ...(prev[teamId] ?? { url: null, name: '', finish: 'gloss' }),
          liveryId: null,
          url,
          name,
          driverId: null,
        },
      }));
    },
    [activeTeam.id]
  );

  const handleRenameLivery = useCallback(
    (liveryId: string, newName: string) => {
      const teamId = activeTeam.id;
      setLiveriesByTeam((prev) => ({
        ...prev,
        [teamId]: (prev[teamId] ?? []).map((item) =>
          item.id === liveryId ? { ...item, name: newName } : item
        ),
      }));
      setTeamLiveries((prev) => {
        const cur = prev[teamId];
        if (!cur || cur.liveryId !== liveryId) return prev;
        return {
          ...prev,
          [teamId]: { ...cur, name: newName },
        };
      });
    },
    [activeTeam.id]
  );

  const handleBindLiveryDriver = useCallback(
    (liveryId: string, driverId: string | null) => {
      const teamId = activeTeam.id;
      setLiveriesByTeam((prev) => ({
        ...prev,
        [teamId]: (prev[teamId] ?? []).map((item) =>
          item.id === liveryId ? { ...item, driverId } : item
        ),
      }));
      setTeamLiveries((prev) => {
        const cur = prev[teamId];
        const targetItem = (liveriesByTeamRef.current[teamId] ?? []).find(
          (i) => i.id === liveryId
        );
        if (
          !cur ||
          (cur.liveryId !== liveryId &&
            (!targetItem || cur.url !== targetItem.url))
        ) {
          return prev;
        }
        return {
          ...prev,
          [teamId]: { ...cur, liveryId, driverId },
        };
      });
    },
    [activeTeam.id]
  );

  const handleDeleteLivery = useCallback(
    (liveryId: string) => {
      const teamId = activeTeam.id;
      const currentList = liveriesByTeamRef.current[teamId] ?? [];
      const deletedItem = currentList.find((i) => i.id === liveryId);
      const remaining = currentList.filter((i) => i.id !== liveryId);

      setLiveriesByTeam((prev) => ({
        ...prev,
        [teamId]: remaining,
      }));

      setTeamLiveries((prev) => {
        const cur = prev[teamId];
        if (!cur) return prev;
        const wasEquipped =
          cur.liveryId === liveryId ||
          (deletedItem && cur.url === deletedItem.url);
        if (!wasEquipped) return prev;

        const nextFirst = remaining[0];
        return {
          ...prev,
          [teamId]: nextFirst
            ? {
                liveryId: nextFirst.id,
                url: nextFirst.url,
                name: nextFirst.name,
                finish: cur.finish,
                driverId: nextFirst.driverId ?? null,
              }
            : {
                liveryId: null,
                url: null,
                name: '素车白底（空白基础贴图）',
                finish: cur.finish,
                driverId: null,
              },
        };
      });
    },
    [activeTeam.id]
  );

  const handleChangeFinish = useCallback(
    (finish: PaintFinish) => {
      const teamId = activeTeam.id;
      setTeamLiveries((prev) => ({
        ...prev,
        [teamId]: {
          ...(prev[teamId] ?? { url: null, name: '素车白底（空白基础贴图）', finish: 'gloss' }),
          finish,
        },
      }));
    },
    [activeTeam.id]
  );

  // Carousel mode pointer drag / touch swipe handlers
  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    if (mode !== 'carousel' || teamManagerOpen) return;
    pointerDownRef.current = { x: e.clientX, active: true };
    wasDraggingRef.current = false;
  };

  const handleCanvasPointerMove = (e: React.PointerEvent) => {
    if (mode !== 'carousel' || teamManagerOpen || !pointerDownRef.current.active) return;
    const dx = e.clientX - pointerDownRef.current.x;
    if (Math.abs(dx) > 14) {
      wasDraggingRef.current = true;
    }
    if (Math.abs(dx) >= 64) {
      handleStepTeam(dx < 0 ? 1 : -1);
      pointerDownRef.current.x = e.clientX;
    }
  };

  const handleCanvasPointerUp = () => {
    pointerDownRef.current.active = false;
    window.setTimeout(() => {
      wasDraggingRef.current = false;
    }, 60);
  };

  const handleCanvasWheel = (e: React.WheelEvent) => {
    if (mode !== 'carousel' || drawerOpen || teamManagerOpen) return;
    const now = performance.now();
    if (now - wheelCooldownRef.current < 240) return;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(delta) < 18) return;
    wheelCooldownRef.current = now;
    handleStepTeam(delta > 0 ? 1 : -1);
  };

  // Full-window drag & drop support
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!isDraggingFile) setIsDraggingFile(true);
  };
  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setIsDraggingFile(false);
    }
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      handleUploadFile(file);
    }
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative h-screen w-screen overflow-hidden transition-[background] duration-700"
      style={{
        background: `radial-gradient(ellipse 85% 65% at 50% 34%, ${activeTeam.bgTop} 0%, ${activeTeam.bgBottom} 76%, #010203 100%)`,
      }}
    >
      {/* ==================== GIANT CENTERED SHOWROOM TYPOGRAPHY ==================== */}
      {!trackRunActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-[24%] -translate-y-1/2 z-0 flex items-center justify-center overflow-hidden px-4"
        >
          <h1
            key={activeTeam.id}
            className={`font-display font-black uppercase tracking-[0.14em] text-center whitespace-nowrap leading-none select-none transition-all duration-700 ${
              hudTelemetry.isRacing
                ? 'scale-105 opacity-30 blur-[1px]'
                : 'scale-100 opacity-100 blur-0'
            }`}
            style={{
              fontSize:
                activeTeam.backdropText.length > 9
                  ? 'clamp(2.4rem, 9.8vw, 10.2rem)'
                  : 'clamp(3.6rem, 13.5vw, 13.5rem)',
              background: `linear-gradient(180deg, ${activeTeam.accentHex}44 0%, rgba(255,255,255,0.16) 45%, rgba(255,255,255,0.015) 100%)`,
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            {activeTeam.backdropText}
          </h1>
        </div>
      )}

      {/* ==================== 3D WEBGL SHOWROOM CANVAS ==================== */}
      <div
        className={`relative z-10 h-full w-full ${
          mode === 'carousel' ? 'touch-pan-y cursor-grab active:cursor-grabbing' : ''
        }`}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        onWheel={handleCanvasWheel}
      >
        <ShowroomScene
          mode={mode}
          teams={teams}
          virtualIndex={virtualIndex}
          activeTeam={activeTeam}
          teamLiveries={teamLiveries}
          activePreset={activePreset}
          presetTrigger={presetTrigger}
          showDriver={showDriver}
          tireCompound={tireCompound}
          steerAngleDeg={steerAngleDeg}
          windTunnelEnabled={windTunnelEnabled}
          trackRunActive={trackRunActive}
          trackId={trackId}
          trackSessionMode={trackSessionMode}
          trackCamMode={trackCamMode}
          trackStartLightsLit={trackStartLightsLit}
          trackPoseRef={trackPoseRef}
          collisionSparksRef={collisionSparksRef}
          aiCars={aiCars}
          aiCarsRef={aiCarsRef}
          captureCanvasRef={captureCanvasRef}
          telemetryRef={telemetryRef}
          wasDraggingRef={wasDraggingRef}
          gamepadInputRef={gamepadInputRef}
          gamepadThrottleBarRef={gamepadThrottleBarRef}
          gamepadBrakeBarRef={gamepadBrakeBarRef}
          tiltInputRef={tiltInputRef}
          tiltSteerDotRef={tiltSteerDotRef}
          onGamepadConnectionChange={handleGamepadConnectionChange}
          onGamepadToggleDrs={handleToggleDrs}
          onGamepadToggleGear={handleToggleTrackGearMode}
          onGamepadRestart={handleRestartTrackRun}
          onStepTeam={handleStepTeam}
          onEnterDetail={handleEnterDetail}
        />
      </div>

      {/* ==================== DUAL-MODE CINEMA HUD OVERLAY ==================== */}
      <ShowroomHUD
        mode={mode}
        teams={teams}
        activeTeam={activeTeam}
        activeLivery={activeLivery}
        activeTeamLiveries={activeTeamLiveryList}
        activePreset={activePreset}
        telemetry={hudTelemetry}
        isMuted={isMuted}
        drawerOpen={drawerOpen}
        tireCompound={tireCompound}
        steerAngleDeg={steerAngleDeg}
        windTunnelEnabled={windTunnelEnabled}
        photoMode={photoMode}
        launchState={launchState}
        trackRunHud={trackRunHud}
        trackControlMode={trackControlMode}
        controlPickerOpen={controlPickerOpen}
        isPreRaceStaging={isPreRaceStaging}
        tiltPermission={tiltPermission}
        tiltInverted={tiltInverted}
        tiltToastMsg={tiltToastMsg}
        tiltSteerDotRef={tiltSteerDotRef}
        gamepadConnected={gamepadConnected}
        gamepadThrottleBarRef={gamepadThrottleBarRef}
        gamepadBrakeBarRef={gamepadBrakeBarRef}
        onSelectControlMode={handleSelectControlMode}
        onConfirmControlModal={handleConfirmControlModal}
        onOpenControlSwitcher={handleOpenControlSwitcher}
        onCalibrateTilt={handleCalibrateTilt}
        onToggleTiltInvert={handleToggleTiltInvert}
        onSetTiltPedal={handleSetTiltPedal}
        onStepTeam={handleStepTeam}
        onJumpToTeam={handleJumpToTeam}
        onEnterDetail={handleEnterDetail}
        onBackToCarousel={handleBackToCarousel}
        onOpenTeamManager={() => {
          setDrawerOpen(false);
          setTeamModalViewMode('all');
          setTeamManagerOpen(true);
        }}
        onOpenCurrentTeamManager={() => {
          setDrawerOpen(false);
          setTeamModalViewMode('current');
          setTeamManagerOpen(true);
        }}
        onSelectLiveryItem={handleSelectLiveryItem}
        onRenameLivery={handleRenameLivery}
        onBindLiveryDriver={handleBindLiveryDriver}
        onDeleteLivery={handleDeleteLivery}
        onUploadFile={handleUploadFile}
        onSelectPreset={(id) => {
          setActivePreset(id);
          setPresetTrigger((n) => n + 1);
        }}
        onChangeTireCompound={setTireCompound}
        onChangeSteerAngle={setSteerAngleDeg}
        onToggleWindTunnel={() => setWindTunnelEnabled((w) => !w)}
        onStartLaunchChallenge={handleStartLaunchChallenge}
        onExitLaunchChallenge={handleExitLaunchChallenge}
        onStartTrackRun={handleStartTrackRun}
        onSelectTrack={handleSelectTrack}
        onSelectSessionMode={handleSelectSessionMode}
        onSelectRaceGridSize={handleSelectRaceGridSize}
        onSelectRaceLaps={handleSelectRaceLaps}
        onRestartTrackRun={handleRestartTrackRun}
        onExitTrackRun={handleExitTrackRun}
        onToggleTrackCam={handleToggleTrackCam}
        onToggleTrackGearMode={handleToggleTrackGearMode}
        onToggleDrs={handleToggleDrs}
        onTogglePhotoMode={() => {
          setDrawerOpen(false);
          setPhotoMode((p) => !p);
        }}
        onExportPoster={handleExportPoster}
        onToggleMute={() => setIsMuted((m) => !m)}
        onToggleDrawer={() => setDrawerOpen((o) => !o)}
        onRaceStart={handleRaceStart}
        onRaceEnd={handleRaceEnd}
      />

      {/* ==================== PER-TEAM STUDIO SETTINGS DRAWER ==================== */}
      <StudioDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activeTeam={activeTeam}
        activeLivery={activeLivery}
        showDriver={showDriver}
        onToggleDriver={() => setShowDriver((v) => !v)}
        onUploadFile={handleUploadFile}
        onSelectLiveryPreset={handleSelectLiveryPreset}
        onChangeFinish={handleChangeFinish}
      />

      {/* ==================== F1 TEAM DOSSIER & DRIVER LINEUP MODAL ==================== */}
      <TeamManagerModal
        open={teamManagerOpen}
        initialViewMode={teamModalViewMode}
        teams={teams}
        liveriesByTeam={liveriesByTeam}
        activeTeamId={activeTeam.id}
        overLimitDetected={overLimitDetected}
        onClose={() => setTeamManagerOpen(false)}
        onAddTeam={handleAddTeam}
        onUpdateTeam={handleUpdateTeam}
        onDeleteTeam={handleDeleteTeam}
        onJumpToTeamId={handleJumpToTeamId}
        onSyncDefaultDrivers={handleSyncDefaultDrivers}
        onResetDefaults={() => {
          void handleResetDefaultGarage();
        }}
      />

      {/* Non-destructive Toast Warning if IndexedDB already had > MAX_TEAMS (20) records */}
      {overLimitDetected && !overLimitToastDismissed && !teamManagerOpen && (
        <div className="fixed bottom-4 right-4 z-40 flex max-w-sm items-start gap-2.5 rounded-2xl border border-amber-400/40 bg-[#0a0d14]/95 px-4 py-3 text-xs text-amber-200 shadow-2xl backdrop-blur-xl">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <div className="flex-1">
            检测到本地 IndexedDB 存有 <strong>{teams.length}</strong> 支车队（超出上限 {MAX_TEAMS} 支），已完整保留全部数据，仅限制继续新增。
          </div>
          <button
            type="button"
            onClick={() => setOverLimitToastDismissed(true)}
            className="text-white/50 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ==================== FULLSCREEN DRAG & DROP OVERLAY ==================== */}
      {isDraggingFile && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md">
          <div
            className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-12 py-10 text-center"
            style={{ borderColor: activeTeam.accentHex }}
          >
            <Upload className="h-10 w-10" style={{ color: activeTeam.accentHex }} />
            <div className="font-display text-lg font-bold tracking-[0.18em] text-white">
              释放上传至 {activeTeam.backdropText}
            </div>
            <div className="text-xs text-white/60">
              支持 PNG / JPG（1024×1024），仅应用到当前车队并自动保存
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
