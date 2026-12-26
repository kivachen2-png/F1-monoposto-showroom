import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Flag,
  FlaskConical,
  Gauge,
  Layers,
  Pencil,
  Plus,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Trash2,
  Upload,
  User,
  Video,
  Volume2,
  VolumeX,
  Wind,
  X,
} from 'lucide-react';
import {
  deriveDriverShortCode,
  formatCountryShort,
  formatDriverTag,
  MAX_TEAMS,
  TeamConfig,
} from '../data/teams';
import { TRACK_LIST } from '../track/circuitData';
import { TrackMinimap } from './TrackMinimap';
import { TeamLogoBadge } from './TeamLogoBadge';
import {
  AppMode,
  CAMERA_PRESETS,
  CameraPresetId,
  LaunchChallengeState,
  LiveryItem,
  RaceGridSize,
  RaceLapTarget,
  TeamLiveryState,
  TelemetryState,
  TIRE_COMPOUNDS,
  TireCompound,
  TrackId,
  TrackRunHudState,
  TrackSessionMode,
} from '../types';

function formatLapTime(ms: number | null): string {
  if (ms === null || ms <= 0) return '--:--.---';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const millis = Math.floor(ms % 1000);
  return `${mins}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

interface ShowroomHUDProps {
  mode: AppMode;
  teams: TeamConfig[];
  activeTeam: TeamConfig;
  activeLivery: TeamLiveryState;
  activeTeamLiveries: LiveryItem[];
  activePreset: CameraPresetId;
  telemetry: TelemetryState;
  isMuted: boolean;
  drawerOpen: boolean;
  tireCompound: TireCompound;
  steerAngleDeg: number;
  windTunnelEnabled: boolean;
  photoMode: boolean;
  launchState: LaunchChallengeState;
  trackRunHud: TrackRunHudState;
  gamepadConnected: boolean;
  gamepadThrottleBarRef: React.MutableRefObject<HTMLDivElement | null>;
  gamepadBrakeBarRef: React.MutableRefObject<HTMLDivElement | null>;
  onStepTeam: (delta: number) => void;
  onJumpToTeam: (targetTeamIndex: number) => void;
  onEnterDetail: () => void;
  onBackToCarousel: () => void;
  onOpenTeamManager: () => void;
  onOpenCurrentTeamManager: () => void;
  onSelectLiveryItem: (item: LiveryItem) => void;
  onRenameLivery: (liveryId: string, newName: string) => void;
  onBindLiveryDriver: (liveryId: string, driverId: string | null) => void;
  onDeleteLivery: (liveryId: string) => void;
  onUploadFile: (file: File) => void;
  onSelectPreset: (id: CameraPresetId) => void;
  onChangeTireCompound: (compound: TireCompound) => void;
  onChangeSteerAngle: (deg: number) => void;
  onToggleWindTunnel: () => void;
  onStartLaunchChallenge: () => void;
  onExitLaunchChallenge: () => void;
  onStartTrackRun: () => void;
  onSelectTrack: (id: TrackId) => void;
  onSelectSessionMode: (mode: TrackSessionMode) => void;
  onSelectRaceGridSize: (gridSize: RaceGridSize) => void;
  onSelectRaceLaps: (laps: RaceLapTarget) => void;
  onRestartTrackRun: () => void;
  onExitTrackRun: () => void;
  onToggleTrackCam: () => void;
  onToggleTrackGearMode: () => void;
  onToggleDrs: () => void;
  onTogglePhotoMode: () => void;
  onExportPoster: () => void;
  onToggleMute: () => void;
  onToggleDrawer: () => void;
  onRaceStart: () => void;
  onRaceEnd: () => void;
}

const RPM_SEGMENTS = 12;

export const ShowroomHUD: React.FC<ShowroomHUDProps> = ({
  mode,
  teams,
  activeTeam,
  activeLivery,
  activeTeamLiveries,
  activePreset,
  telemetry,
  isMuted,
  drawerOpen,
  tireCompound,
  steerAngleDeg,
  windTunnelEnabled,
  photoMode,
  launchState,
  trackRunHud,
  gamepadConnected,
  gamepadThrottleBarRef,
  gamepadBrakeBarRef,
  onStepTeam,
  onJumpToTeam,
  onEnterDetail,
  onBackToCarousel,
  onOpenTeamManager,
  onOpenCurrentTeamManager,
  onSelectLiveryItem,
  onRenameLivery,
  onBindLiveryDriver,
  onDeleteLivery,
  onUploadFile,
  onSelectPreset,
  onChangeTireCompound,
  onChangeSteerAngle,
  onToggleWindTunnel,
  onStartLaunchChallenge,
  onExitLaunchChallenge,
  onStartTrackRun,
  onSelectTrack,
  onSelectSessionMode,
  onSelectRaceGridSize,
  onSelectRaceLaps,
  onRestartTrackRun,
  onExitTrackRun,
  onToggleTrackCam,
  onToggleTrackGearMode,
  onToggleDrs,
  onTogglePhotoMode,
  onExportPoster,
  onToggleMute,
  onToggleDrawer,
  onRaceStart,
  onRaceEnd,
}) => {
  const quickUploadRef = useRef<HTMLInputElement>(null);
  const liveryDropdownRef = useRef<HTMLDivElement>(null);
  const trackLabDropdownRef = useRef<HTMLDivElement>(null);
  const [liveryMenuOpen, setLiveryMenuOpen] = useState(false);
  const [trackLabOpen, setTrackLabOpen] = useState(false);
  const [editingLiveryId, setEditingLiveryId] = useState<string | null>(null);
  const [editingLiveryName, setEditingLiveryName] = useState('');

  // Auto-collapse dropdowns when leaving detail mode, switching teams, or starting race
  useEffect(() => {
    setLiveryMenuOpen(false);
    setTrackLabOpen(false);
    setEditingLiveryId(null);
  }, [mode, activeTeam.id]);

  useEffect(() => {
    if (telemetry.isRacing) {
      setLiveryMenuOpen(false);
      setTrackLabOpen(false);
    }
  }, [telemetry.isRacing]);

  // Collapse dropdowns when clicking outside or pressing Escape
  useEffect(() => {
    if (!liveryMenuOpen && !trackLabOpen) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        liveryMenuOpen &&
        liveryDropdownRef.current &&
        !liveryDropdownRef.current.contains(target)
      ) {
        setLiveryMenuOpen(false);
      }
      if (
        trackLabOpen &&
        trackLabDropdownRef.current &&
        !trackLabDropdownRef.current.contains(target)
      ) {
        setTrackLabOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        setLiveryMenuOpen(false);
        setTrackLabOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [liveryMenuOpen, trackLabOpen]);

  const speedInt = Math.round(telemetry.speed);
  const speedDisplay = String(speedInt).padStart(3, '0');
  const speedRatio = Math.min(1, telemetry.speed / 338);
  const rpmRatio = Math.min(1, Math.max(0, (telemetry.rpm - 4500) / 10500));
  const activeRpmLights = Math.round(rpmRatio * RPM_SEGMENTS);
  const gearLabel =
    telemetry.gear === -1 ? 'R' : telemetry.gear === 0 ? 'N' : String(telemetry.gear);

  // TRACK RUN Dedicated Driving HUD (Full Left P1..P24 Standings + Right Minimap above D/R & Speedometer)
  if (mode === 'detail' && trackRunHud.active) {
    const allStandings = trackRunHud.standings;
    const playerStandingPos =
      allStandings.find((s) => s.isPlayer)?.position ?? 1;

    return (
      <div className="pointer-events-none fixed inset-0 z-20 p-3.5 sm:p-5">
        {/* ==================== TOP BAR: LEFT CONTROLS | CLEAR GANTRY CENTER | RIGHT LAP TIMER ==================== */}
        <header className="flex items-start justify-between gap-3">
          <div className="flex flex-col items-start gap-1.5">
            <div className="pointer-events-auto flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onExitTrackRun}
                className="group flex h-9 items-center gap-2 rounded-full border border-white/20 bg-black/60 px-3.5 text-xs font-medium tracking-wider text-white backdrop-blur-md transition hover:border-white/45 hover:bg-white/12 cursor-pointer"
              >
                <ArrowLeft
                  className="h-4 w-4 transition-transform group-hover:-translate-x-0.5"
                  style={{ color: activeTeam.accentHex }}
                />
                <span>退出赛道试跑</span>
              </button>

              <button
                type="button"
                onClick={onToggleTrackCam}
                className="flex h-9 items-center gap-2 rounded-full border border-white/20 bg-black/60 px-3.5 text-xs font-medium tracking-wider text-white backdrop-blur-md transition hover:border-white/45 hover:bg-white/12 cursor-pointer"
              >
                <Video className="h-3.5 w-3.5" style={{ color: activeTeam.accentHex }} />
                <span>
                  {trackRunHud.camMode === 'chase' ? '车尾追焦' : 'T-Cam 驾驶舱'}
                </span>
              </button>

              <button
                type="button"
                onClick={onRestartTrackRun}
                title="重新发车 (快捷键 R / 手柄 □·X)"
                className="flex h-9 items-center gap-1.5 rounded-full border border-white/20 bg-black/60 px-3.5 text-xs font-medium tracking-wider text-white backdrop-blur-md transition hover:border-white/45 hover:bg-white/12 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" style={{ color: activeTeam.accentHex }} />
                <span className="hidden sm:inline">重新发车 (R)</span>
              </button>
            </div>

            {/* Gamepad Connected Corner Badge + Zero-Rerender Ref-Driven R2/L2 Linear Bars */}
            {gamepadConnected && (
              <div className="flex items-center gap-2.5 rounded-full border border-emerald-400/30 bg-[#070a0f]/80 px-3 py-1 backdrop-blur-xl shadow-lg">
                <span className="flex items-center gap-1.5 text-[11px] font-medium tracking-wider text-emerald-200 whitespace-nowrap">
                  <span aria-hidden="true">🎮</span>
                  <span>手柄已连接</span>
                </span>
                <div className="h-3 w-px bg-white/15" />
                <div
                  className="flex w-16 sm:w-20 flex-col gap-1"
                  title="R2/RT 线性油门 (绿) · L2/LT 线性刹车 (红)"
                >
                  <div className="h-[2.5px] w-full overflow-hidden rounded-full bg-white/12">
                    <div
                      ref={gamepadThrottleBarRef}
                      className="h-full rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]"
                      style={{ width: '0%' }}
                    />
                  </div>
                  <div className="h-[2.5px] w-full overflow-hidden rounded-full bg-white/12">
                    <div
                      ref={gamepadBrakeBarRef}
                      className="h-full rounded-full bg-rose-500 shadow-[0_0_6px_rgba(244,63,94,0.9)]"
                      style={{ width: '0%' }}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Top-Right Stack: Session Mode + Laps + Mute (Row 1), Circuit Selector (Row 2), Lap Timer (Row 3) */}
          <div className="flex flex-col items-end gap-1.5">
            {/* Row 1: Practice / Grand Prix Race Mode + 12/24 Grid Size + Lap Count (1/3/5) + Mute */}
            <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
              <div className="flex items-center gap-1 rounded-full border border-white/15 bg-black/65 p-1 backdrop-blur-xl shadow-lg">
                {(
                  [
                    { id: 'practice', label: '单人练习' },
                    { id: 'race', label: '正赛模式' },
                  ] as const
                ).map((m) => {
                  const active = trackRunHud.sessionMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSelectSessionMode(m.id);
                      }}
                      className={`whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-semibold tracking-wider transition cursor-pointer ${
                        active
                          ? 'text-white'
                          : 'text-white/55 hover:text-white/90 hover:bg-white/5'
                      }`}
                      style={
                        active
                          ? {
                              backgroundColor: `${activeTeam.accentHex}38`,
                              border: `1px solid ${activeTeam.accentHex}aa`,
                            }
                          : { border: '1px solid transparent' }
                      }
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>

              {trackRunHud.sessionMode === 'race' && (
                <>
                  {/* 12-Car / 24-Car Full Grid Switcher */}
                  <div className="flex items-center gap-0.5 rounded-full border border-white/15 bg-black/65 p-1 backdrop-blur-xl shadow-lg">
                    {([12, 24] as const).map((gridSize) => {
                      const active = trackRunHud.raceGridSize === gridSize;
                      return (
                        <button
                          key={gridSize}
                          type="button"
                          onClick={(e) => {
                            e.currentTarget.blur();
                            onSelectRaceGridSize(gridSize);
                          }}
                          className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold tracking-wider transition cursor-pointer ${
                            active
                              ? 'text-white'
                              : 'text-white/50 hover:text-white/90'
                          }`}
                          style={
                            active
                              ? {
                                  backgroundColor: `${activeTeam.accentHex}33`,
                                  border: `1px solid ${activeTeam.accentHex}99`,
                                }
                              : { border: '1px solid transparent' }
                          }
                        >
                          {gridSize} 车
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-0.5 rounded-full border border-white/15 bg-black/65 p-1 backdrop-blur-xl shadow-lg">
                    {([1, 3, 5] as const).map((laps) => {
                      const active = trackRunHud.raceTotalLaps === laps;
                      return (
                        <button
                          key={laps}
                          type="button"
                          onClick={(e) => {
                            e.currentTarget.blur();
                            onSelectRaceLaps(laps);
                          }}
                          className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'text-white/50 hover:text-white/90'
                          }`}
                        >
                          {laps} 圈
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              <button
                type="button"
                onClick={onToggleMute}
                title={isMuted ? '开启引擎声浪' : '静音引擎声浪'}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/60 text-white/80 backdrop-blur-md transition hover:border-white/40 hover:text-white cursor-pointer"
              >
                {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
            </div>

            {/* Row 2: Compact Circuit Selector Capsule (练习圈 1 / 上海国际赛车场) */}
            <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/15 bg-black/65 p-1 backdrop-blur-xl shadow-lg">
              {TRACK_LIST.map((t) => {
                const isSelected = trackRunHud.trackId === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onSelectTrack(t.id);
                    }}
                    className={`whitespace-nowrap rounded-full px-3.5 py-1 text-[11px] font-medium tracking-wider transition cursor-pointer ${
                      isSelected
                        ? 'text-white'
                        : 'text-white/55 hover:text-white/90 hover:bg-white/5'
                    }`}
                    style={
                      isSelected
                        ? {
                            backgroundColor: `${activeTeam.accentHex}33`,
                            border: `1px solid ${activeTeam.accentHex}99`,
                          }
                        : { border: '1px solid transparent' }
                    }
                  >
                    {t.name}
                  </button>
                );
              })}
            </div>

            {/* Row 3: Crisp Non-Overlapping F1 Lap Timer Card */}
            <div className="flex items-center gap-3 rounded-2xl border border-white/15 bg-[#070a0f]/85 px-3.5 py-1.5 backdrop-blur-xl shadow-xl">
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <Timer className="h-3.5 w-3.5 shrink-0" style={{ color: activeTeam.accentHex }} />
                <span className="font-tech text-[10px] tracking-[0.16em] text-white/45 uppercase">
                  LAP
                </span>
                <span className="font-mono text-sm font-bold text-white tabular-nums">
                  {trackRunHud.sessionMode === 'race'
                    ? `${Math.min(trackRunHud.lapCount, trackRunHud.raceTotalLaps)}/${trackRunHud.raceTotalLaps}`
                    : trackRunHud.lapCount}
                </span>
              </div>
              <div className="h-3.5 w-px bg-white/15" />
              <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                <span className="font-tech text-[10px] tracking-[0.14em] text-white/45 uppercase">
                  CUR
                </span>
                <span className="font-mono text-sm font-bold text-white tabular-nums tracking-normal">
                  {formatLapTime(trackRunHud.currentLapMs)}
                </span>
              </div>
              <div className="hidden sm:block h-3.5 w-px bg-white/15" />
              <div className="hidden sm:flex items-baseline gap-1.5 whitespace-nowrap">
                <span className="font-tech text-[10px] tracking-[0.14em] text-purple-300/75 uppercase">
                  BEST
                </span>
                <span className="font-mono text-sm font-bold text-purple-300 tabular-nums tracking-normal">
                  {formatLapTime(trackRunHud.bestLapMs)}
                </span>
              </div>
              {trackRunHud.reactionMs !== null && (
                <>
                  <div className="hidden md:block h-3.5 w-px bg-white/15" />
                  <div className="hidden md:flex items-baseline gap-1.5 whitespace-nowrap">
                    <span className="font-tech text-[10px] tracking-[0.14em] text-emerald-300/80 uppercase">
                      RT
                    </span>
                    <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums tracking-normal">
                      {(trackRunHud.reactionMs / 1000).toFixed(3)}s
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* Subtle Yellow OFF TRACK / Cyan SLIPSTREAM Pills */}
            {trackRunHud.isOffTrack && (
              <div className="flex items-center gap-1.5 rounded-full border border-amber-400/70 bg-amber-950/80 px-3 py-0.5 font-display text-[10.5px] font-bold tracking-[0.18em] text-amber-300 backdrop-blur-md uppercase shadow-lg animate-pulse whitespace-nowrap">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                <span>OFF TRACK · 限速 75</span>
              </div>
            )}
            {trackRunHud.inSlipstream && !trackRunHud.isOffTrack && (
              <div className="flex items-center gap-1.5 rounded-full border border-cyan-400/70 bg-cyan-950/80 px-3 py-0.5 font-display text-[10px] font-bold tracking-[0.18em] text-cyan-200 backdrop-blur-md uppercase shadow-lg whitespace-nowrap">
                <span>SLIPSTREAM · 尾流加速</span>
              </div>
            )}
          </div>
        </header>

        {/* ==================== LEFT FULL-COLUMN LIVE TIMING TOWER (ALL P1..P24 DRIVERS, ZERO ELLIPSIS) ==================== */}
        {trackRunHud.sessionMode === 'race' && allStandings.length > 0 && (
          <div
            className={`fixed left-3.5 sm:left-5 ${
              gamepadConnected ? 'top-[88px] sm:top-[96px]' : 'top-[54px] sm:top-[62px]'
            } bottom-3.5 sm:bottom-5 flex items-center pointer-events-none`}
          >
            <aside className="flex max-h-full w-[124px] sm:w-[132px] flex-col rounded-2xl border border-white/12 bg-[#06090e]/82 px-2 py-1.5 backdrop-blur-xl shadow-2xl">
              <div className="mb-1 flex items-center justify-between border-b border-white/10 pb-1 font-tech text-[9px] font-bold tracking-[0.14em] text-white/50 uppercase shrink-0">
                <span>STANDINGS</span>
                <span style={{ color: activeTeam.accentHex }}>
                  P{playerStandingPos}/{allStandings.length}
                </span>
              </div>

              <div className="flex flex-col gap-[1px] overflow-y-auto">
                {allStandings.map((row) => (
                  <div
                    key={row.id}
                    className={`flex h-[17px] items-center justify-between rounded px-1.5 text-[10px] leading-none transition-colors ${
                      row.isPlayer ? 'font-bold text-white' : 'text-white/80'
                    }`}
                    style={
                      row.isPlayer
                        ? {
                            backgroundColor: `${row.accentHex}38`,
                            border: `1px solid ${row.accentHex}aa`,
                          }
                        : { border: '1px solid transparent' }
                    }
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-[22px] text-left font-mono text-[9.5px] tabular-nums shrink-0 ${
                          row.isPlayer ? 'text-white font-bold' : 'text-white/55'
                        }`}
                      >
                        P{row.position}
                      </span>
                      <span
                        className="h-2.5 w-1 rounded-full shrink-0"
                        style={{ backgroundColor: row.accentHex }}
                      />
                      <span className="font-display text-[10px] tracking-wider truncate">
                        {row.shortCode}
                      </span>
                    </div>
                    {row.isPlayer && (
                      <span
                        className="rounded px-1 py-[1px] text-[7.5px] font-bold leading-none tracking-wider text-black shrink-0"
                        style={{ backgroundColor: row.accentHex }}
                      >
                        YOU
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </aside>
          </div>
        )}

        {/* ==================== CHECKERED-FLAG RACE FINISH RESULT CARD ==================== */}
        {trackRunHud.sessionMode === 'race' && trackRunHud.raceFinished && (
          <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-black/45 backdrop-blur-sm p-4">
            <div
              className="flex w-full max-w-sm flex-col items-center rounded-3xl border bg-[#070b11]/92 px-7 py-6 text-center backdrop-blur-2xl shadow-2xl"
              style={{
                borderColor: `${activeTeam.accentHex}88`,
                boxShadow: `0 0 42px ${activeTeam.accentHex}33`,
              }}
            >
              <span className="font-tech text-[10px] font-bold tracking-[0.28em] text-white/55 uppercase">
                CHECKERED FLAG · 完赛结算
              </span>
              <div
                className="mt-2 font-display text-6xl font-black italic leading-none"
                style={{ color: activeTeam.accentHex }}
              >
                P{trackRunHud.raceFinishPosition ?? 1}
              </div>
              <div className="mt-1 text-xs font-medium tracking-wider text-white/75">
                {activeTeam.name} · {trackRunHud.standings.length} 车 · {trackRunHud.raceTotalLaps} 圈正赛
              </div>

              <div className="mt-5 grid w-full grid-cols-2 gap-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                <div className="flex flex-col items-center">
                  <span className="font-tech text-[9px] tracking-[0.18em] text-white/45 uppercase">
                    总用时 TOTAL
                  </span>
                  <span className="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
                    {formatLapTime(trackRunHud.raceTotalTimeMs)}
                  </span>
                </div>
                <div className="flex flex-col items-center">
                  <span className="font-tech text-[9px] tracking-[0.18em] text-purple-300/70 uppercase">
                    最快单圈 BEST
                  </span>
                  <span className="mt-0.5 font-mono text-sm font-bold text-purple-300 tabular-nums">
                    {formatLapTime(trackRunHud.bestLapMs)}
                  </span>
                </div>
              </div>

              <div className="mt-5 flex w-full items-center gap-2.5">
                <button
                  type="button"
                  onClick={onRestartTrackRun}
                  className="flex-1 rounded-full py-2.5 text-xs font-bold tracking-wider text-black transition hover:brightness-110 cursor-pointer"
                  style={{ backgroundColor: activeTeam.accentHex }}
                >
                  再来一局 (随机顺位)
                </button>
                <button
                  type="button"
                  onClick={() => onSelectSessionMode('practice')}
                  className="rounded-full border border-white/20 bg-white/5 px-4 py-2.5 text-xs font-medium text-white/85 transition hover:bg-white/12 cursor-pointer"
                >
                  单人练习
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== BOTTOM CENTER: GANTRY START BANNER + KEYBIND HINT ==================== */}
        <div className="fixed bottom-3.5 sm:bottom-5 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
          {trackRunHud.startPhase === 'countdown' && (
            <div className="rounded-full border border-red-500/40 bg-red-950/75 px-4 py-1 font-display text-[11px] font-bold tracking-[0.18em] text-red-200 backdrop-blur-md uppercase whitespace-nowrap">
              WAIT FOR LIGHTS OUT · 等待龙门架五灯熄灭 ({trackRunHud.startLightsLit}/5)
            </div>
          )}
          {trackRunHud.startPhase === 'go' && trackRunHud.reactionMs === null && (
            <div className="rounded-full border border-emerald-400/60 bg-emerald-950/85 px-5 py-1.5 font-display text-xs font-black tracking-[0.22em] text-emerald-300 backdrop-blur-md uppercase animate-pulse whitespace-nowrap">
              {gamepadConnected
                ? 'LIGHTS OUT! 立即踩 R2 / 按 SPACE 弹射起步！'
                : 'LIGHTS OUT! 立即按 SPACE 弹射起步！'}
            </div>
          )}
          {trackRunHud.startPhase === 'jump_start' && (
            <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-red-500/70 bg-red-950/85 px-4 py-1.5 backdrop-blur-md whitespace-nowrap">
              <span className="font-display text-xs font-black tracking-[0.18em] text-red-300 uppercase">
                JUMP START 抢跑！
              </span>
              <button
                type="button"
                onClick={onRestartTrackRun}
                className="rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-medium text-white hover:bg-white/25 cursor-pointer"
              >
                {gamepadConnected ? '按 R / □·X 重新发车' : '按 R 重新发车'}
              </button>
            </div>
          )}

          <div className="hidden lg:block rounded-full border border-white/10 bg-black/55 px-4 py-1.5 font-tech text-[10px] tracking-[0.18em] text-white/60 backdrop-blur-md uppercase whitespace-nowrap">
            {gamepadConnected
              ? 'R2/SPACE 线性油门 · L2/S 线性刹车 · L3/←→ 转向 · R1·A/D DRS · △·Y/G 切挡 · □·X/R 重发'
              : 'SPACE 油门 · ← / → 转向 · ↓ / S 刹车 · D 手动DRS · G 切挡(D/R) · R 重新发车'}
          </div>
        </div>

        {/* ==================== BOTTOM RIGHT: 2D TRACK MINIMAP (ABOVE) + D/R GEAR + SPEEDOMETER ==================== */}
        <div className="fixed right-3.5 bottom-3.5 sm:right-5 sm:bottom-5 flex flex-col items-end text-right">
          {/* Compact 2D Circuit Minimap aligned flush to right edge directly above D/R gear switch */}
          <div className="mb-2">
            <TrackMinimap
              trackId={trackRunHud.trackId}
              carX={trackRunHud.carX}
              carZ={trackRunHud.carZ}
              carHeading={trackRunHud.carHeading}
              teamAccentHex={activeTeam.accentHex}
              standings={
                trackRunHud.sessionMode === 'race' ? trackRunHud.standings : undefined
              }
              compact
            />
          </div>

          {/* F1 Cyber Skewed Dual-Segment [ D · N/1-8 ] | [ R ] Gear Selector */}
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleTrackGearMode();
            }}
            title="切换前进 (D) / 倒挡 (R) (快捷键 G)"
            className="pointer-events-auto group mb-2 flex w-[158px] sm:w-[176px] items-stretch gap-1.5 -skew-x-12 rounded-xl border border-white/15 bg-[#070a0f]/85 p-1.5 backdrop-blur-xl shadow-2xl transition hover:border-white/30 cursor-pointer select-none"
            style={{
              backgroundImage:
                'repeating-linear-gradient(135deg, rgba(255,255,255,0.03) 0px, rgba(255,255,255,0.03) 2px, transparent 2px, transparent 5px)',
            }}
          >
              {/* Segment 1: D · Live Gear (N / 1-8) */}
              <div
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 transition-all duration-200 ${
                  trackRunHud.gearMode === 'D'
                    ? 'text-white'
                    : 'bg-white/[0.03] text-white/25 border border-transparent'
                }`}
                style={
                  trackRunHud.gearMode === 'D'
                    ? {
                        backgroundColor: `${activeTeam.accentHex}26`,
                        border: `1px solid ${activeTeam.accentHex}cc`,
                        boxShadow: `0 0 18px ${activeTeam.accentHex}55, inset 0 0 10px ${activeTeam.accentHex}22`,
                      }
                    : undefined
                }
              >
                <span className="skew-x-12 flex items-baseline gap-1.5">
                  <span
                    className="font-display italic text-xl sm:text-2xl font-black leading-none tracking-tight"
                    style={{
                      color:
                        trackRunHud.gearMode === 'D'
                          ? activeTeam.accentHex
                          : 'rgba(255,255,255,0.28)',
                    }}
                  >
                    D
                  </span>
                  <span
                    className="text-xs font-bold leading-none"
                    style={{
                      color:
                        trackRunHud.gearMode === 'D'
                          ? 'rgba(255,255,255,0.5)'
                          : 'rgba(255,255,255,0.16)',
                    }}
                  >
                    ·
                  </span>
                  <span
                    className="font-display italic text-base sm:text-lg font-black leading-none tabular-nums"
                    style={{
                      color:
                        trackRunHud.gearMode === 'D'
                          ? '#ffffff'
                          : 'rgba(255,255,255,0.22)',
                    }}
                  >
                    {trackRunHud.gearMode === 'D' ? gearLabel : 'N'}
                  </span>
                </span>
              </div>

              {/* Segment 2: R (Reverse) */}
              <div
                className={`flex w-[54px] sm:w-[60px] items-center justify-center rounded-lg px-2 py-1.5 transition-all duration-200 ${
                  trackRunHud.gearMode === 'R'
                    ? 'border border-red-400/90 bg-gradient-to-br from-red-600/45 to-amber-500/35 text-red-100 shadow-[0_0_20px_rgba(239,68,68,0.65),inset_0_0_10px_rgba(251,191,36,0.25)]'
                    : 'border border-transparent bg-white/[0.03] text-white/25'
                }`}
              >
                <span className="skew-x-12 font-display italic text-xl sm:text-2xl font-black leading-none tracking-tight">
                  R
                </span>
              </div>
            </button>

            <div className="mb-1 flex items-center gap-2">
              <span className="flex items-center gap-1 rounded border border-white/15 bg-black/55 px-1.5 py-0.5 font-tech text-[9px] font-semibold tracking-[0.14em] text-white/55 backdrop-blur-sm">
                <kbd className="font-mono text-[9px] font-bold text-white/90">G</kbd>
                <span>切挡</span>
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleDrs();
                }}
                title="手动开关 DRS (速度 ≥ 200 km/h 可用，快捷键 D)"
                className={`pointer-events-auto flex items-center gap-1 rounded px-2 py-0.5 font-tech text-[10px] font-bold tracking-[0.18em] transition-all duration-150 cursor-pointer ${
                  telemetry.drsEnabled
                    ? 'bg-emerald-400/35 text-emerald-100 border border-emerald-300 shadow-[0_0_18px_rgba(52,211,153,0.85)]'
                    : telemetry.drsAvailable
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/80 shadow-[0_0_12px_rgba(52,211,153,0.5)] animate-pulse'
                    : 'bg-white/5 text-white/30 border border-white/10'
                }`}
              >
                <span>DRS</span>
                <kbd className="font-mono text-[8px] opacity-75">D</kbd>
              </button>
              <div className="flex items-center gap-1 rounded border border-white/15 bg-black/50 px-2 py-0.5 backdrop-blur-sm">
                <span className="font-tech text-[10px] tracking-widest text-white/45">
                  GEAR
                </span>
                <span
                  className="font-display text-xs font-bold w-3.5 text-center"
                  style={{
                    color:
                      telemetry.gear === -1
                        ? '#f87171'
                        : telemetry.gear > 0
                        ? activeTeam.accentHex
                        : '#94a3b8',
                  }}
                >
                  {gearLabel}
                </span>
              </div>
            </div>

            <span
              className="font-display text-5xl sm:text-6xl font-bold tracking-tight tabular-nums leading-none text-white"
              style={{
                textShadow: telemetry.isRacing
                  ? `0 0 24px ${activeTeam.accentHex}88`
                  : '0 2px 16px rgba(0,0,0,0.65)',
              }}
            >
              {speedDisplay}
            </span>

            <div className="mt-1 flex items-center gap-2 font-tech text-[10px] tracking-[0.26em] text-white/55">
              <Gauge className="h-3 w-3" style={{ color: activeTeam.accentHex }} />
              <span>KM/H</span>
              <span className="text-white/25">|</span>
              <span className="tabular-nums">
                {Math.round(telemetry.rpm).toLocaleString()} RPM
              </span>
            </div>

            <div className="mt-2 flex items-center gap-1">
              {Array.from({ length: RPM_SEGMENTS }).map((_, i) => {
                const lit =
                  i < activeRpmLights && (telemetry.isRacing || telemetry.speed > 2);
                const color =
                  i < 4
                    ? '#10b981'
                    : i < 8
                    ? '#f59e0b'
                    : i < 10
                    ? '#ef4444'
                    : '#a855f7';
                return (
                  <span
                    key={i}
                    className="h-1.5 w-2.5 rounded-full transition-all duration-75"
                    style={{
                      backgroundColor: lit ? color : 'rgba(255,255,255,0.1)',
                      boxShadow: lit ? `0 0 8px ${color}` : 'none',
                    }}
                  />
                );
              })}
            </div>
        </div>
      </div>
    );
  }

  // Photo Studio Mode: hide all HUD clutter, leaving only minimal HD Export & Exit corner buttons
  if (mode === 'detail' && photoMode) {
    return (
      <div className="pointer-events-none fixed inset-0 z-30 flex items-end justify-end p-5 sm:p-7">
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={onExportPoster}
            className="flex h-9 items-center gap-2 rounded-full border border-white/25 bg-black/60 px-4 text-xs font-medium tracking-wider text-white backdrop-blur-md transition hover:border-white/55 hover:bg-white/15 cursor-pointer"
            style={{ boxShadow: `0 0 18px ${activeTeam.accentHex}33` }}
          >
            <Download className="h-3.5 w-3.5" style={{ color: activeTeam.accentHex }} />
            <span>保存高清海报</span>
          </button>
          <button
            type="button"
            onClick={onTogglePhotoMode}
            title="退出拍照模式 (ESC)"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white/80 backdrop-blur-md transition hover:border-white/50 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }
  const teamNumberLabel = String(activeTeam.index + 1).padStart(2, '0');
  const totalTeamsLabel = String(teams.length).padStart(2, '0');
  const hasCustomSkin = Boolean(activeLivery.url);

  // Resolve bound driver for the currently equipped livery (if any)
  const currentLiveryObj =
    (activeLivery.liveryId
      ? activeTeamLiveries.find((l) => l.id === activeLivery.liveryId)
      : undefined) ??
    activeTeamLiveries.find((l) => l.url === activeLivery.url);
  const boundDriverId = currentLiveryObj?.driverId ?? activeLivery.driverId ?? null;
  const boundDriver = boundDriverId
    ? activeTeam.drivers.find((d) => d.id === boundDriverId) ?? null
    : null;

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-4 sm:p-7">
      {/* ==================== TOP HEADER BAR ==================== */}
      <header className="flex items-start justify-between gap-4">
        {/* Top-left: Brand (Carousel) OR Back Button + Collapsible Livery Library Pill (Detail) */}
        <div className="pointer-events-auto flex items-center gap-2.5">
          {mode === 'detail' ? (
            <>
              <button
                type="button"
                onClick={onBackToCarousel}
                className="group flex h-10 items-center gap-2 rounded-full border border-white/20 bg-black/55 px-4 text-xs sm:text-sm font-medium tracking-wider text-white backdrop-blur-md transition hover:border-white/45 hover:bg-white/12 cursor-pointer"
              >
                <ArrowLeft
                  className="h-4 w-4 transition-transform group-hover:-translate-x-0.5"
                  style={{ color: activeTeam.accentHex }}
                />
                <span>返回车队展厅</span>
              </button>

              {/* Default-collapsed Livery Library pill + smooth dropdown */}
              <div ref={liveryDropdownRef} className="relative">
                <button
                  type="button"
                  onClick={() => setLiveryMenuOpen((o) => !o)}
                  className={`flex h-10 items-center gap-2 rounded-full border px-3.5 text-xs font-medium tracking-wider text-white backdrop-blur-md transition cursor-pointer ${
                    liveryMenuOpen
                      ? 'border-white/45 bg-white/15'
                      : 'border-white/18 bg-black/55 hover:border-white/40 hover:bg-white/10'
                  }`}
                  style={
                    liveryMenuOpen
                      ? { boxShadow: `0 0 18px ${activeTeam.accentHex}33` }
                      : undefined
                  }
                >
                  <Layers
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: activeTeam.accentHex }}
                  />
                  <span>涂装库 · {activeTeamLiveries.length}款</span>
                  {boundDriver && (
                    <span
                      className="rounded-full px-1.5 py-0.2 font-display text-[10px] font-bold"
                      style={{
                        backgroundColor: `${activeTeam.accentHex}30`,
                        color: activeTeam.accentHex,
                      }}
                    >
                      #{boundDriver.number} {deriveDriverShortCode(boundDriver.name, boundDriver.shortCode)}
                    </span>
                  )}
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-white/65 transition-transform duration-200 ${
                      liveryMenuOpen ? 'rotate-180' : 'rotate-0'
                    }`}
                  />
                </button>

                {/* Smooth Collapsible Dropdown Popover (Rename + Driver Binding + Delete + Upload) */}
                <div
                  className={`absolute left-0 top-12 z-30 w-[304px] sm:w-[338px] origin-top-left rounded-2xl border border-white/15 bg-[#070a0f]/95 backdrop-blur-2xl shadow-2xl overflow-hidden transition-all duration-200 ${
                    liveryMenuOpen
                      ? 'opacity-100 scale-100 translate-y-0 pointer-events-auto'
                      : 'opacity-0 scale-95 -translate-y-1.5 pointer-events-none'
                  }`}
                >
                  <div className="max-h-[52vh] overflow-y-auto p-2.5 space-y-2">
                    {activeTeamLiveries.length === 0 ? (
                      <div className="px-2 py-5 text-center text-[11px] text-white/45">
                        当前车队暂无涂装，赛车显示为素车白底
                      </div>
                    ) : (
                      activeTeamLiveries.map((item) => {
                        const selected =
                          activeLivery.liveryId === item.id ||
                          (!activeLivery.liveryId && activeLivery.url === item.url);
                        const isEditing = editingLiveryId === item.id;
                        const itemDriver = item.driverId
                          ? activeTeam.drivers.find((d) => d.id === item.driverId)
                          : null;

                        return (
                          <div
                            key={item.id}
                            className={`rounded-xl border p-2 transition ${
                              selected
                                ? 'bg-white/12 text-white shadow-sm'
                                : 'border-white/8 bg-white/[0.03] text-white/80 hover:border-white/18 hover:bg-white/[0.07]'
                            }`}
                            style={
                              selected
                                ? {
                                    borderColor: `${activeTeam.accentHex}cc`,
                                    boxShadow: `0 0 14px ${activeTeam.accentHex}26`,
                                  }
                                : undefined
                            }
                          >
                            {/* Top Row: Clickable Thumbnail + Title / Inline Rename + Actions */}
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => onSelectLiveryItem(item)}
                                className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-white/15 bg-black/60 cursor-pointer"
                              >
                                <img
                                  src={item.url}
                                  alt={item.name}
                                  loading="lazy"
                                  className="h-full w-full object-cover"
                                />
                              </button>

                              <div className="min-w-0 flex-1">
                                {isEditing ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="text"
                                      value={editingLiveryName}
                                      maxLength={32}
                                      autoFocus
                                      onChange={(e) => setEditingLiveryName(e.target.value)}
                                      onKeyDown={(e) => {
                                        e.stopPropagation();
                                        if (e.key === 'Enter') {
                                          const trimmed = editingLiveryName.trim();
                                          if (trimmed) onRenameLivery(item.id, trimmed);
                                          setEditingLiveryId(null);
                                        } else if (e.key === 'Escape') {
                                          setEditingLiveryId(null);
                                        }
                                      }}
                                      className="w-full rounded-md border border-white/30 bg-black/70 px-2 py-0.5 text-xs text-white outline-none"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const trimmed = editingLiveryName.trim();
                                        if (trimmed) onRenameLivery(item.id, trimmed);
                                        setEditingLiveryId(null);
                                      }}
                                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/15 text-emerald-300 hover:bg-white/25 cursor-pointer"
                                    >
                                      <Check className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => onSelectLiveryItem(item)}
                                    className="flex w-full flex-col text-left cursor-pointer"
                                  >
                                    <div className="flex items-center gap-1.5">
                                      <span className="truncate text-xs font-semibold leading-tight">
                                        {item.name}
                                      </span>
                                      {item.isCustom && (
                                        <span
                                          className="shrink-0 rounded px-1 py-0.2 font-tech text-[8px] uppercase text-black font-bold"
                                          style={{ backgroundColor: activeTeam.accentHex }}
                                        >
                                          自定义
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-0.5 flex items-center gap-1.5 truncate font-tech text-[9px] tracking-wider text-white/45">
                                      {itemDriver ? (
                                        <span style={{ color: activeTeam.accentHex }}>
                                          {formatDriverTag(itemDriver)} ({itemDriver.countryCode})
                                        </span>
                                      ) : (
                                        <span>通用涂装 · {item.filename}</span>
                                      )}
                                    </div>
                                  </button>
                                )}
                              </div>

                              {/* Rename & Delete buttons */}
                              {!isEditing && (
                                <div className="flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    title="重命名涂装"
                                    onClick={() => {
                                      setEditingLiveryId(item.id);
                                      setEditingLiveryName(item.name);
                                    }}
                                    className="flex h-7 w-7 items-center justify-center rounded-lg text-white/45 transition hover:bg-white/10 hover:text-white cursor-pointer"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    title="删除此涂装"
                                    onClick={() => onDeleteLivery(item.id)}
                                    className="flex h-7 w-7 items-center justify-center rounded-lg text-white/45 transition hover:bg-red-500/15 hover:text-red-300 cursor-pointer"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              )}
                            </div>

                            {/* Bottom Row: Bind Driver Dropdown */}
                            <div className="mt-1.5 flex items-center gap-1.5 border-t border-white/8 pt-1.5">
                              <User className="h-3 w-3 shrink-0 text-white/40" />
                              <span className="text-[10px] text-white/45 shrink-0">
                                绑定车手:
                              </span>
                              <select
                                value={item.driverId ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  onBindLiveryDriver(item.id, val ? val : null);
                                }}
                                className="min-w-0 flex-1 rounded-md border border-white/12 bg-[#0b1018] px-1.5 py-0.5 text-[10px] text-white/85 outline-none focus:border-white/35 cursor-pointer"
                              >
                                <option value="">通用 / 未指定</option>
                                {activeTeam.drivers.map((drv, dIdx) => (
                                  <option key={drv.id} value={drv.id}>
                                    [{dIdx + 1}号] {formatDriverTag(drv)} ({drv.countryCode})
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="border-t border-white/10 p-2 bg-black/35">
                    <input
                      ref={quickUploadRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          onUploadFile(file);
                          e.target.value = '';
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => quickUploadRef.current?.click()}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/25 bg-white/[0.04] py-1.5 text-[11px] font-medium text-white/85 transition hover:border-white/50 hover:bg-white/10 hover:text-white cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" style={{ color: activeTeam.accentHex }} />
                      <span>+ 上传新涂装 (永久存入 IndexedDB)</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Default-collapsed TRACK LAB dropdown console */}
              <div ref={trackLabDropdownRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setLiveryMenuOpen(false);
                    setTrackLabOpen((o) => !o);
                  }}
                  className={`flex h-10 items-center gap-2 rounded-full border px-3.5 text-xs font-medium tracking-wider text-white backdrop-blur-md transition cursor-pointer ${
                    trackLabOpen || windTunnelEnabled || launchState.phase !== 'idle'
                      ? 'border-white/45 bg-white/15'
                      : 'border-white/18 bg-black/55 hover:border-white/40 hover:bg-white/10'
                  }`}
                  style={
                    trackLabOpen || windTunnelEnabled
                      ? { boxShadow: `0 0 18px ${activeTeam.accentHex}33` }
                      : undefined
                  }
                >
                  <FlaskConical
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: activeTeam.accentHex }}
                  />
                  <span className="font-display text-[11px] tracking-[0.14em]">
                    TRACK LAB
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-white/65 transition-transform duration-200 ${
                      trackLabOpen ? 'rotate-180' : 'rotate-0'
                    }`}
                  />
                </button>

                {/* TRACK LAB Popover */}
                <div
                  className={`absolute left-0 top-12 z-30 w-[278px] sm:w-[296px] origin-top-left rounded-2xl border border-white/15 bg-[#070a0f]/94 backdrop-blur-2xl shadow-2xl p-3.5 space-y-4 transition-all duration-200 ${
                    trackLabOpen
                      ? 'opacity-100 scale-100 translate-y-0 pointer-events-auto'
                      : 'opacity-0 scale-95 -translate-y-1.5 pointer-events-none'
                  }`}
                >
                  {/* 1. Pirelli Tire Compound */}
                  <div>
                    <div className="mb-2 flex items-center justify-between text-[11px]">
                      <span className="font-medium tracking-wider text-white/85">
                        Pirelli 轮胎配方
                      </span>
                      <span className="font-tech text-[10px] text-white/50">
                        {TIRE_COMPOUNDS[tireCompound].label}
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5">
                      {(Object.keys(TIRE_COMPOUNDS) as TireCompound[]).map((key) => {
                        const c = TIRE_COMPOUNDS[key];
                        const active = tireCompound === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            title={c.label}
                            onClick={() => onChangeTireCompound(key)}
                            className={`flex flex-col items-center justify-center gap-1 rounded-xl border py-1.5 transition cursor-pointer ${
                              active
                                ? 'border-white/60 bg-white/15 text-white'
                                : 'border-white/10 bg-white/[0.03] text-white/60 hover:border-white/30 hover:text-white'
                            }`}
                          >
                            <span
                              className="h-3.5 w-3.5 rounded-full border-2 border-black/60"
                              style={{
                                backgroundColor: c.color,
                                boxShadow: active ? `0 0 10px ${c.color}` : 'none',
                              }}
                            />
                            <span className="font-display text-[10px] font-bold">
                              {c.code}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* 2. Front Wheel & Steering Wheel Pose Slider */}
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[11px]">
                      <span className="font-medium tracking-wider text-white/85">
                        前轮转向摆拍
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-tech text-[10px] tabular-nums text-white/65">
                          {steerAngleDeg > 0 ? `+${steerAngleDeg}°` : `${steerAngleDeg}°`}
                        </span>
                        {steerAngleDeg !== 0 && (
                          <button
                            type="button"
                            onClick={() => onChangeSteerAngle(0)}
                            className="flex items-center gap-0.5 rounded bg-white/10 px-1.5 py-0.5 text-[9px] text-white/75 hover:bg-white/20 cursor-pointer"
                          >
                            <RotateCcw className="h-2.5 w-2.5" />
                            回正
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="range"
                      min={-25}
                      max={25}
                      step={1}
                      value={steerAngleDeg}
                      onChange={(e) => onChangeSteerAngle(Number(e.target.value))}
                      className="w-full accent-white cursor-pointer"
                    />
                  </div>

                  {/* 3. Aero Wind Tunnel Switch */}
                  <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <Wind
                        className="h-4 w-4 shrink-0"
                        style={{ color: activeTeam.accentHex }}
                      />
                      <div>
                        <div className="text-xs font-medium text-white/90">
                          风洞气流模拟
                        </div>
                        <div className="text-[10px] text-white/45">
                          开 DRS 时尾翼流线自动变平直
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={windTunnelEnabled}
                      onClick={onToggleWindTunnel}
                      className={`relative inline-flex h-5 w-10 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                        windTunnelEnabled
                          ? 'border-white/40 bg-white/90'
                          : 'border-white/15 bg-white/10'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                          windTunnelEnabled
                            ? 'translate-x-5 bg-black'
                            : 'translate-x-1 bg-white/70'
                        }`}
                      />
                    </button>
                  </div>

                  {/* 3b. Manual DRS Flap Switch (Inspect rear wing & Wind Tunnel streamlines live in garage!) */}
                  <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <span
                        className="flex h-5 items-center rounded px-1.5 font-tech text-[9px] font-bold tracking-wider"
                        style={{
                          backgroundColor: telemetry.drsEnabled
                            ? 'rgba(52,211,153,0.28)'
                            : 'rgba(255,255,255,0.08)',
                          color: telemetry.drsEnabled ? '#6ee7b7' : 'rgba(255,255,255,0.6)',
                        }}
                      >
                        DRS
                      </span>
                      <div>
                        <div className="text-xs font-medium text-white/90">
                          DRS 尾翼开合
                        </div>
                        <div className="text-[10px] text-white/45">
                          快捷键 D · 绕后缘枢轴上抬张开
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={telemetry.drsEnabled}
                      onClick={onToggleDrs}
                      className={`relative inline-flex h-5 w-10 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                        telemetry.drsEnabled
                          ? 'border-emerald-300/70 bg-emerald-400'
                          : 'border-white/15 bg-white/10'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
                          telemetry.drsEnabled
                            ? 'translate-x-5 bg-black'
                            : 'translate-x-1 bg-white/70'
                        }`}
                      />
                    </button>
                  </div>

                  {/* 4 & 5. Lights Out Launch Challenge + Photo Studio Mode + TRACK RUN */}
                  <div className="grid grid-cols-2 gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setTrackLabOpen(false);
                        if (launchState.phase === 'idle') {
                          onStartLaunchChallenge();
                        } else {
                          onExitLaunchChallenge();
                        }
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/15 py-2 text-[11px] font-medium text-red-100 transition hover:border-red-400 hover:bg-red-500/25 cursor-pointer"
                    >
                      <Flag className="h-3.5 w-3.5 text-red-400" />
                      <span>
                        {launchState.phase === 'idle' ? '五灯起步测试' : '退出起步测试'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setTrackLabOpen(false);
                        onTogglePhotoMode();
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] py-2 text-[11px] font-medium text-white/90 transition hover:border-white/40 hover:bg-white/15 cursor-pointer"
                    >
                      <Camera
                        className="h-3.5 w-3.5"
                        style={{ color: activeTeam.accentHex }}
                      />
                      <span>隐藏 UI 拍照</span>
                    </button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <>
              <div
                className="h-7 w-1 rounded-full transition-colors duration-500"
                style={{
                  backgroundColor: activeTeam.accentHex,
                  boxShadow: `0 0 14px ${activeTeam.accentHex}`,
                }}
              />
              <div>
                <div className="font-display text-sm sm:text-base font-bold tracking-[0.22em] text-white">
                  MONOPOSTO{' '}
                  <span
                    className="transition-colors duration-500"
                    style={{ color: activeTeam.accentHex }}
                  >
                    26
                  </span>
                </div>
                <div className="font-tech text-[10px] tracking-[0.28em] text-white/45 uppercase">
                  {teams.length} Teams 3D Showroom
                </div>
              </div>
            </>
          )}
        </div>

        {/* Top-center / Right-adjacent Team Capsule (Clickable in Detail Mode to edit current team dossier & drivers) */}
        <div
          className={`${
            mode === 'detail' ? 'hidden sm:flex' : 'hidden md:flex'
          } flex-col items-center text-center pt-0.5`}
        >
          {mode === 'carousel' ? (
            <>
              <span className="font-tech text-[10px] tracking-[0.38em] text-white/50 uppercase">
                2026 FORMULA ONE · TEAM {teamNumberLabel} / {totalTeamsLabel}
              </span>
              <span className="mt-1 font-tech text-[11px] tracking-[0.42em] text-white/25 uppercase">
                INFINITE COVERFLOW GARAGE
              </span>
            </>
          ) : (
            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                onClick={onOpenCurrentTeamManager}
                title="点击编辑当前车队档案与车手阵容"
                className="pointer-events-auto group flex items-center gap-2 rounded-full border border-white/18 bg-black/55 px-3.5 py-1 backdrop-blur-md transition-all duration-200 hover:scale-[1.02] hover:border-white/50 hover:bg-white/14 cursor-pointer"
                style={{
                  boxShadow: `0 0 16px ${activeTeam.accentHex}1f`,
                }}
              >
                <TeamLogoBadge team={activeTeam} size="sm" />
                <span className="font-display text-xs font-bold tracking-[0.14em] text-white uppercase">
                  {activeTeam.name}
                </span>
                <span className="font-tech text-[10px] text-white/60">
                  {formatCountryShort(activeTeam.countryCode)}
                </span>
                <Pencil className="h-3 w-3 text-white/35 transition-colors group-hover:text-white/90" />
              </button>
              {boundDriver ? (
                <div
                  className="flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-tech text-[10px] font-semibold tracking-wider backdrop-blur-md"
                  style={{
                    borderColor: `${activeTeam.accentHex}77`,
                    backgroundColor: `${activeTeam.accentHex}22`,
                    color: '#ffffff',
                  }}
                >
                  <span style={{ color: activeTeam.accentHex }}>
                    {formatDriverTag(boundDriver)}
                  </span>
                  <span className="text-white/60">
                    {formatCountryShort(boundDriver.countryCode)}
                  </span>
                </div>
              ) : (
                <span className="font-tech text-[10px] tracking-[0.32em] text-white/30 uppercase">
                  {activeLivery.name} · 通用涂装
                </span>
              )}
            </div>
          )}
        </div>

        {/* Top-right Actions (Manage Teams button in Carousel + Mute/Garage Drawer) */}
        <div className="pointer-events-auto flex items-center gap-2">
          {mode === 'carousel' && (
            <button
              type="button"
              onClick={onOpenTeamManager}
              className="flex h-9 items-center gap-2 rounded-full border border-white/20 bg-black/55 px-3.5 text-xs font-medium tracking-wider text-white backdrop-blur-md transition hover:border-white/45 hover:bg-white/12 cursor-pointer"
              style={{ boxShadow: `0 0 16px ${activeTeam.accentHex}24` }}
            >
              <Shield
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: activeTeam.accentHex }}
              />
              <span>管理车队</span>
              <span className="rounded-full bg-white/10 px-1.5 py-0.2 font-mono text-[10px] text-white/65 tabular-nums">
                {teams.length}/{MAX_TEAMS}
              </span>
            </button>
          )}

          {mode === 'detail' && (
            <button
              type="button"
              onClick={onToggleMute}
              title={isMuted ? '开启引擎声浪' : '静音引擎声浪'}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/75 backdrop-blur-md transition hover:border-white/35 hover:text-white cursor-pointer"
            >
              {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleDrawer}
            className="flex h-9 items-center gap-2 rounded-full border border-white/15 bg-black/50 px-3.5 text-xs font-medium tracking-wider text-white/90 backdrop-blur-md transition hover:border-white/40 hover:bg-white/10 cursor-pointer"
          >
            <Upload
              className="h-3.5 w-3.5 transition-colors duration-500"
              style={{ color: activeTeam.accentHex }}
            />
            <span className="hidden sm:inline">
              {mode === 'detail' ? '上传涂装 / 车库设置' : '当前车队涂装'}
            </span>
            <SlidersHorizontal className="h-3.5 w-3.5 text-white/55" />
          </button>
        </div>
      </header>

      {/* ==================== FIA 5-RED-LIGHTS LAUNCH CHALLENGE GANTRY ==================== */}
      {mode === 'detail' && launchState.phase !== 'idle' && (
        <div className="pointer-events-auto fixed left-1/2 top-20 z-30 -translate-x-1/2 flex flex-col items-center gap-2.5 rounded-2xl border border-white/15 bg-[#070a0f]/90 px-5 py-3.5 backdrop-blur-xl shadow-2xl">
          {/* 5 FIA Starting Light Pods */}
          <div className="flex items-center gap-2.5">
            {[1, 2, 3, 4, 5].map((idx) => {
              const lit = idx <= launchState.litCount;
              return (
                <div
                  key={idx}
                  className="flex flex-col gap-1 rounded-lg border border-white/10 bg-black/80 p-1.5"
                >
                  <span
                    className="h-3.5 w-3.5 rounded-full transition-all duration-75"
                    style={{
                      backgroundColor: lit ? '#ff1e1e' : '#1f242c',
                      boxShadow: lit ? '0 0 16px #ff1e1e, 0 0 6px #ff6b6b' : 'none',
                    }}
                  />
                  <span
                    className="h-3.5 w-3.5 rounded-full transition-all duration-75"
                    style={{
                      backgroundColor: lit ? '#ff1e1e' : '#1f242c',
                      boxShadow: lit ? '0 0 16px #ff1e1e, 0 0 6px #ff6b6b' : 'none',
                    }}
                  />
                </div>
              );
            })}
          </div>

          {/* Status & Telemetry Result */}
          {launchState.phase === 'ready' && (
            <div className="text-center text-xs text-white/85">
              按住 <span className="font-display font-bold text-white">SPACE</span> 或下方油门蓄力拉高转速，等 5 灯熄灭瞬间松手弹射！
            </div>
          )}
          {launchState.phase === 'counting' && (
            <div className="font-display text-xs font-bold tracking-[0.2em] text-red-400 uppercase animate-pulse">
              HOLD CLUTCH · 保持按住蓄力，切勿抢跑！
            </div>
          )}
          {launchState.phase === 'go' && (
            <div className="font-display text-sm font-black tracking-[0.26em] text-emerald-400 uppercase animate-bounce">
              LIGHTS OUT! 立即松手弹射！
            </div>
          )}
          {launchState.phase === 'jump_start' && (
            <div className="flex items-center gap-3">
              <span className="font-display text-xs font-bold tracking-[0.18em] text-red-400 uppercase">
                JUMP START 抢跑犯规！
              </span>
              <button
                type="button"
                onClick={onStartLaunchChallenge}
                className="rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[11px] font-medium text-white hover:bg-white/20 cursor-pointer"
              >
                再测一次
              </button>
              <button
                type="button"
                onClick={onExitLaunchChallenge}
                className="text-[11px] text-white/50 hover:text-white cursor-pointer"
              >
                退出
              </button>
            </div>
          )}
          {launchState.phase === 'finished' && (
            <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
              <div className="flex items-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1">
                <span className="text-white/60">反应时间</span>
                <span className="font-display font-bold text-emerald-300 tabular-nums">
                  {launchState.reactionMs !== null
                    ? `${(launchState.reactionMs / 1000).toFixed(3)}s`
                    : '--'}
                </span>
              </div>
              <div className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1">
                <span className="text-white/60">0–200 km/h</span>
                <span
                  className="font-display font-bold tabular-nums"
                  style={{ color: activeTeam.accentHex }}
                >
                  {launchState.zeroTo200Ms !== null
                    ? `${(launchState.zeroTo200Ms / 1000).toFixed(2)}s`
                    : '冲刺测速中...'}
                </span>
              </div>
              <button
                type="button"
                onClick={onStartLaunchChallenge}
                className="rounded-full border border-white/25 bg-white/10 px-3 py-1 text-[11px] font-medium text-white hover:bg-white/20 cursor-pointer"
              >
                再来一局
              </button>
              <button
                type="button"
                onClick={onExitLaunchChallenge}
                className="text-[11px] text-white/50 hover:text-white cursor-pointer"
              >
                关闭
              </button>
            </div>
          )}
        </div>
      )}

      {/* ==================== MIDDLE OVERLAY (CAROUSEL ARROWS vs DETAIL TELEMETRY) ==================== */}
      {mode === 'carousel' ? (
        <div className="flex items-center justify-between px-0 sm:px-2">
          <button
            type="button"
            aria-label="上一支车队"
            onClick={() => onStepTeam(-1)}
            className="pointer-events-auto flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/80 backdrop-blur-md transition hover:scale-105 hover:border-white/40 hover:bg-white/12 hover:text-white cursor-pointer"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>

          <button
            type="button"
            aria-label="下一支车队"
            onClick={() => onStepTeam(1)}
            className="pointer-events-auto flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-full border border-white/15 bg-black/45 text-white/80 backdrop-blur-md transition hover:scale-105 hover:border-white/40 hover:bg-white/12 hover:text-white cursor-pointer"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between px-1 sm:px-2">
          {/* Standalone Left-Edge Hover-Expand "前往赛道 / GO TO TRACK" Checkered Flag Button */}
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onStartTrackRun();
            }}
            title="前往赛道 (GO TO TRACK)"
            className={`pointer-events-auto group flex h-12 items-center rounded-2xl border bg-[#070b10]/72 p-1.5 backdrop-blur-xl transition-all duration-300 ease-out hover:bg-[#0b1118]/90 hover:pr-3.5 cursor-pointer select-none ${
              telemetry.isRacing ? 'opacity-25 pointer-events-none' : 'opacity-100'
            }`}
            style={{
              borderColor: `${activeTeam.accentHex}77`,
              boxShadow: `0 0 20px ${activeTeam.accentHex}24, inset 0 1px 0 rgba(255,255,255,0.08)`,
            }}
          >
            {/* Custom Racing Checkered Flag SVG Icon (Always visible) */}
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-transform duration-300 group-hover:rotate-[-6deg] group-hover:scale-105"
              style={{
                borderColor: `${activeTeam.accentHex}66`,
                backgroundColor: `${activeTeam.accentHex}1f`,
                boxShadow: `0 0 14px ${activeTeam.accentHex}33`,
              }}
            >
              <svg
                viewBox="0 0 28 28"
                fill="none"
                className="h-5 w-5"
                aria-hidden="true"
              >
                {/* Flagpole */}
                <path
                  d="M5.5 4.5V23.5"
                  stroke={activeTeam.accentHex}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                {/* Waving Checkered Racing Flag */}
                <g transform="translate(7.2, 5.2)">
                  <rect x="0" y="0" width="3.8" height="3.6" fill="#ffffff" />
                  <rect x="3.8" y="0" width="3.8" height="3.6" fill="#111827" fillOpacity="0.85" />
                  <rect x="7.6" y="0.6" width="3.8" height="3.6" fill="#ffffff" />
                  <rect x="11.4" y="0.6" width="3.8" height="3.6" fill="#111827" fillOpacity="0.85" />

                  <rect x="0" y="3.6" width="3.8" height="3.6" fill="#111827" fillOpacity="0.85" />
                  <rect x="3.8" y="3.6" width="3.8" height="3.6" fill="#ffffff" />
                  <rect x="7.6" y="4.2" width="3.8" height="3.6" fill="#111827" fillOpacity="0.85" />
                  <rect x="11.4" y="4.2" width="3.8" height="3.6" fill="#ffffff" />

                  <rect x="0" y="7.2" width="3.8" height="3.6" fill="#ffffff" />
                  <rect x="3.8" y="7.2" width="3.8" height="3.6" fill="#111827" fillOpacity="0.85" />
                  <rect x="7.6" y="7.8" width="3.8" height="3.6" fill="#ffffff" />
                  <rect x="11.4" y="7.8" width="3.8" height="3.6" fill="#111827" fillOpacity="0.85" />

                  <path
                    d="M0 0H7.6V0.6H15.2V11.4H7.6V10.8H0V0Z"
                    stroke="rgba(255,255,255,0.45)"
                    strokeWidth="0.7"
                  />
                </g>
              </svg>
            </div>

            {/* Hover-Revealed Text & Arrow */}
            <div className="flex max-w-0 items-center overflow-hidden opacity-0 transition-all duration-300 ease-out group-hover:ml-3 group-hover:max-w-[160px] group-hover:opacity-100">
              <div className="flex flex-col items-start text-left whitespace-nowrap">
                <span className="font-display text-sm font-bold tracking-[0.14em] text-white leading-tight">
                  前往赛道
                </span>
                <span
                  className="mt-0.5 font-tech text-[9px] font-semibold tracking-[0.22em] uppercase"
                  style={{ color: activeTeam.accentHex }}
                >
                  GO TO TRACK
                </span>
              </div>

              <ChevronRight className="ml-2 h-4 w-4 shrink-0 text-white/60 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:text-white" />
            </div>
          </button>

          <div className="flex-1" />

          {/* Right Giant Digital Speedometer + Gear + RPM LEDs */}
          <div className="flex flex-col items-end text-right">
            <div className="mb-1.5 flex items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleDrs();
                }}
                title="全油门 ≥ 200 km/h 自动开启，也可点击或按 D 手动开关 DRS"
                className={`pointer-events-auto flex items-center gap-1 rounded px-2 py-0.5 font-tech text-[10px] font-bold tracking-[0.18em] transition-all duration-150 cursor-pointer ${
                  telemetry.drsEnabled
                    ? 'bg-emerald-400/35 text-emerald-100 border border-emerald-300 shadow-[0_0_18px_rgba(52,211,153,0.85)]'
                    : telemetry.drsAvailable
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/80 shadow-[0_0_12px_rgba(52,211,153,0.5)] animate-pulse'
                    : 'bg-white/5 text-white/30 border border-white/10'
                }`}
              >
                <span>DRS</span>
                <kbd className="font-mono text-[8px] opacity-75">D</kbd>
              </button>
              <div className="flex items-center gap-1 rounded border border-white/15 bg-black/45 px-2 py-0.5 backdrop-blur-sm">
                <span className="font-tech text-[10px] tracking-widest text-white/45">
                  GEAR
                </span>
                <span
                  className="font-display text-xs font-bold w-3.5 text-center"
                  style={{
                    color: telemetry.gear > 0 ? activeTeam.accentHex : '#94a3b8',
                  }}
                >
                  {gearLabel}
                </span>
              </div>
            </div>

            <div className="flex items-baseline gap-1.5">
              <span
                className="font-display text-5xl sm:text-6xl md:text-7xl font-bold tracking-tight tabular-nums leading-none transition-colors duration-150"
                style={{
                  color: telemetry.isRacing ? '#ffffff' : 'rgba(255,255,255,0.88)',
                  textShadow: telemetry.isRacing
                    ? `0 0 28px ${activeTeam.accentHex}88`
                    : '0 2px 18px rgba(0,0,0,0.65)',
                }}
              >
                {speedDisplay}
              </span>
            </div>

            <div className="mt-1 flex items-center gap-2 font-tech text-[10px] tracking-[0.28em] text-white/50">
              <Gauge className="h-3 w-3" style={{ color: activeTeam.accentHex }} />
              <span>KM/H</span>
              <span className="text-white/25">|</span>
              <span className="tabular-nums">
                {Math.round(telemetry.rpm).toLocaleString()} RPM
              </span>
            </div>

            <div className="mt-2.5 flex items-center gap-1">
              {Array.from({ length: RPM_SEGMENTS }).map((_, i) => {
                const lit =
                  i < activeRpmLights && (telemetry.isRacing || telemetry.speed > 2);
                const color =
                  i < 4
                    ? '#10b981'
                    : i < 8
                    ? '#f59e0b'
                    : i < 10
                    ? '#ef4444'
                    : '#a855f7';
                return (
                  <span
                    key={i}
                    className="h-1.5 w-2.5 sm:w-3 rounded-full transition-all duration-75"
                    style={{
                      backgroundColor: lit ? color : 'rgba(255,255,255,0.1)',
                      boxShadow: lit ? `0 0 8px ${color}` : 'none',
                    }}
                  />
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ==================== BOTTOM CONTROLS ==================== */}
      {mode === 'carousel' ? (
        <footer className="flex flex-col items-center gap-3 pb-1">
          {/* Active Team Crest, Country, Drivers & Skin Status */}
          <div className="flex flex-col items-center text-center">
            <div className="flex items-center gap-2.5">
              <TeamLogoBadge team={activeTeam} size="md" />
              <h2 className="font-display text-base sm:text-xl font-bold tracking-[0.16em] text-white uppercase">
                {activeTeam.name}
              </h2>
              <span className="rounded-full border border-white/15 bg-black/50 px-2 py-0.5 font-tech text-[10px] text-white/70">
                {formatCountryShort(activeTeam.countryCode)}
              </span>
            </div>

            {activeTeam.drivers.length > 0 && (
              <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-[11px] text-white/65">
                {boundDriver ? (
                  <span
                    className="rounded-full border px-2.5 py-0.5 font-tech text-[10px] font-semibold"
                    style={{
                      borderColor: `${activeTeam.accentHex}77`,
                      backgroundColor: `${activeTeam.accentHex}20`,
                      color: '#ffffff',
                    }}
                  >
                    当前涂装车手: {formatDriverTag(boundDriver)} ({formatCountryShort(boundDriver.countryCode)})
                  </span>
                ) : (
                  activeTeam.drivers.slice(0, 3).map((drv) => (
                    <span
                      key={drv.id}
                      className="rounded-full border border-white/10 bg-black/40 px-2 py-0.5 font-tech text-[10px] text-white/60"
                    >
                      <strong style={{ color: activeTeam.accentHex }}>
                        {formatDriverTag(drv)}
                      </strong>
                    </span>
                  ))
                )}
              </div>
            )}

            <div className="mt-1 flex items-center gap-2 font-tech text-[10px] tracking-[0.22em] text-white/50 uppercase">
              <span>
                {teamNumberLabel} / {totalTeamsLabel}
              </span>
              <span className="text-white/25">·</span>
              <span style={{ color: hasCustomSkin ? activeTeam.accentHex : undefined }}>
                {hasCustomSkin
                  ? `${activeLivery.name}（共 ${activeTeamLiveries.length} 款涂装）`
                  : '素车白底（可上传 1024×1024 涂装）'}
              </span>
            </div>
          </div>

          {/* Primary Enter Garage CTA */}
          <div className="pointer-events-auto">
            <button
              type="button"
              onClick={onEnterDetail}
              className="group relative flex items-center gap-2.5 rounded-full border px-8 py-2.5 font-display text-xs sm:text-sm font-bold tracking-[0.2em] text-white uppercase backdrop-blur-md transition-all duration-300 hover:scale-[1.03] cursor-pointer"
              style={{
                borderColor: `${activeTeam.accentHex}99`,
                backgroundColor: `${activeTeam.accentHex}24`,
                boxShadow: `0 0 28px ${activeTeam.accentHex}38, inset 0 0 14px ${activeTeam.accentHex}22`,
              }}
            >
              <Sparkles
                className="h-4 w-4 transition-transform group-hover:rotate-12"
                style={{ color: activeTeam.accentHex }}
              />
              <span>进入车库 / 换涂装</span>
            </button>
          </div>

          {/* Dynamic Team Quick Dot Strip (1..20) */}
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-3 py-1.5 backdrop-blur-md max-w-[92vw]">
            {teams.map((t, idx) => {
              const isCurrent = t.id === activeTeam.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  title={`${String(idx + 1).padStart(2, '0')} · ${t.name}`}
                  onClick={() => onJumpToTeam(idx)}
                  className="group flex h-4 items-center justify-center px-0.5 cursor-pointer"
                >
                  <span
                    className="block rounded-full transition-all duration-300"
                    style={{
                      width: isCurrent ? '20px' : '6px',
                      height: '6px',
                      backgroundColor: isCurrent
                        ? t.accentHex
                        : 'rgba(255,255,255,0.25)',
                      boxShadow: isCurrent ? `0 0 10px ${t.accentHex}` : 'none',
                    }}
                  />
                </button>
              );
            })}
          </div>

          <div className="font-tech text-[10px] tracking-[0.2em] text-white/35 uppercase text-center">
            左右滑动 / 滚轮 / 方向键 ← → 无限切换车队 · 点击中间赛车进入单车精修
          </div>
        </footer>
      ) : (
        <footer className="flex flex-col items-center gap-3 pb-1">
          {/* Camera Preset Pills */}
          <div
            className={`pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 rounded-full border border-white/10 bg-black/50 p-1 backdrop-blur-md transition-all duration-300 ${
              telemetry.isRacing ? 'opacity-25 scale-95' : 'opacity-100 scale-100'
            }`}
          >
            {CAMERA_PRESETS.map((preset) => {
              const active = activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onSelectPreset(preset.id)}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium tracking-wider transition cursor-pointer ${
                    active
                      ? 'bg-white text-black shadow-sm'
                      : 'text-white/65 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* HOLD TO RACE Trigger Button */}
          <div className="pointer-events-auto flex flex-col items-center gap-1.5">
            <button
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                onRaceStart();
              }}
              onPointerUp={onRaceEnd}
              onPointerLeave={onRaceEnd}
              onPointerCancel={onRaceEnd}
              className="group relative overflow-hidden rounded-sm border px-9 py-2.5 font-display text-xs sm:text-sm font-bold tracking-[0.28em] uppercase transition-all duration-200 touch-none select-none cursor-pointer"
              style={{
                borderColor: telemetry.isRacing
                  ? activeTeam.accentHex
                  : 'rgba(255,255,255,0.32)',
                backgroundColor: telemetry.isRacing
                  ? `${activeTeam.accentHex}24`
                  : 'rgba(6,8,12,0.68)',
                boxShadow: telemetry.isRacing
                  ? `0 0 32px ${activeTeam.accentHex}55, inset 0 0 18px ${activeTeam.accentHex}33`
                  : '0 6px 24px rgba(0,0,0,0.45)',
              }}
            >
              <div
                className="pointer-events-none absolute inset-y-0 left-0 transition-all duration-75"
                style={{
                  width: `${Math.round(speedRatio * 100)}%`,
                  background: `linear-gradient(90deg, ${activeTeam.accentHex}22, ${activeTeam.accentHex}66)`,
                }}
              />
              <span className="relative z-10 flex items-center gap-2.5 text-white">
                <span
                  className={`h-2 w-2 rounded-full ${
                    telemetry.isRacing || telemetry.isLaunchStaging
                      ? 'animate-ping'
                      : 'animate-pulse-glow'
                  }`}
                  style={{ backgroundColor: activeTeam.accentHex }}
                />
                {launchState.phase === 'ready'
                  ? 'HOLD TO STAGE LAUNCH'
                  : launchState.phase === 'counting'
                  ? 'HOLD CLUTCH · WAIT...'
                  : launchState.phase === 'go'
                  ? 'RELEASE TO LAUNCH!'
                  : telemetry.isRacing
                  ? 'FULL THROTTLE'
                  : 'HOLD TO RACE'}
              </span>
            </button>

            <div className="flex items-center gap-3 font-tech text-[10px] tracking-[0.22em] text-white/35 uppercase">
              <span>按住按钮或空格键 SPACE 飙车</span>
              <span className="hidden sm:inline">·</span>
              <span className="hidden sm:inline">
                {drawerOpen ? 'ESC 关闭设置' : '拖拽 360° 旋转 / 滚轮放大细节'}
              </span>
            </div>
          </div>
        </footer>
      )}
    </div>
  );
};
