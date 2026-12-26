import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowDown,
  ArrowUp,
  Check,
  Database,
  Download,
  Eye,
  Gauge,
  GripVertical,
  ImagePlus,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  clampRating0To10,
  COUNTRY_OPTIONS,
  DEFAULT_CAR_SPEED,
  DEFAULT_DRIVER_SKILL,
  deriveDriverShortCode,
  deriveTeamPaletteFromAccent,
  formatCountryShort,
  MAX_TEAMS,
  TeamConfig,
} from '../data/teams';
import { DriverProfile, LiveryItem } from '../types';
import { TeamLogoBadge } from './TeamLogoBadge';

export type TeamModalViewMode = 'all' | 'current';

interface TeamManagerModalProps {
  open: boolean;
  initialViewMode?: TeamModalViewMode;
  teams: TeamConfig[];
  liveriesByTeam: Record<string, LiveryItem[]>;
  activeTeamId: string;
  overLimitDetected: boolean;
  onClose: () => void;
  onAddTeam: (newTeam: TeamConfig) => void;
  onUpdateTeam: (updatedTeam: TeamConfig) => void;
  onDeleteTeam: (teamId: string) => void;
  onJumpToTeamId: (teamId: string) => void;
  onSyncDefaultDrivers: () => void;
  onResetDefaults: () => void;
}

const PRESET_SWATCHES = [
  '#FF8000',
  '#00D2BE',
  '#1E41FF',
  '#E8002D',
  '#006F62',
  '#F50537',
  '#0090FF',
  '#FACC15',
  '#D4AF37',
  '#A855F7',
];

function getCarSpeedTierLabel(speed: number): string {
  if (speed < 2) return '拖拉机';
  if (speed < 4) return 'GP2引擎';
  if (speed < 6) return '买菜车';
  if (speed < 8) return '地球车';
  if (speed < 10) return '争冠车';
  return '火星车';
}

function getDriverSkillTierLabel(skill: number): string {
  if (skill < 2) return '移动路障';
  if (skill < 4) return '太子爷';
  if (skill < 6) return '围场公务员';
  if (skill < 8) return '拿分机器';
  if (skill < 10) return '冠军相';
  return '外星人';
}

function logoFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Read failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image'));
      img.onload = () => {
        const maxDim = 256;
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
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const TeamManagerModal: React.FC<TeamManagerModalProps> = ({
  open,
  initialViewMode = 'all',
  teams,
  liveriesByTeam,
  activeTeamId,
  overLimitDetected,
  onClose,
  onAddTeam,
  onUpdateTeam,
  onDeleteTeam,
  onJumpToTeamId,
  onSyncDefaultDrivers,
  onResetDefaults,
}) => {
  const [selectedTeamId, setSelectedTeamId] = useState<string>(activeTeamId);
  const [viewMode, setViewMode] = useState<TeamModalViewMode>(initialViewMode);
  const [confirmReset, setConfirmReset] = useState(false);
  const [driverSyncDone, setDriverSyncDone] = useState(false);
  const [exportDone, setExportDone] = useState(false);
  const [dragDriverIdx, setDragDriverIdx] = useState<number | null>(null);
  const [dragOverDriverIdx, setDragOverDriverIdx] = useState<number | null>(null);
  const [inputFocusedDriverId, setInputFocusedDriverId] = useState<string | null>(
    null
  );
  const logoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setSelectedTeamId(activeTeamId);
      setViewMode(initialViewMode);
      setConfirmReset(false);
      setDriverSyncDone(false);
      setExportDone(false);
    }
  }, [open, activeTeamId, initialViewMode]);

  useEffect(() => {
    if (!teams.some((t) => t.id === selectedTeamId) && teams[0]) {
      setSelectedTeamId(teams[0].id);
    }
  }, [teams, selectedTeamId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const selectedTeam =
    teams.find((t) => t.id === selectedTeamId) ?? teams[0];
  const canAddTeam = teams.length < MAX_TEAMS;
  const canDeleteTeam = teams.length > 1;
  const isSingleTeamFocused = viewMode === 'current';

  const handleCreateTeam = () => {
    if (teams.length >= MAX_TEAMS) return;
    const nextNum = teams.length + 1;
    const accent = PRESET_SWATCHES[teams.length % PRESET_SWATCHES.length];
    const palette = deriveTeamPaletteFromAccent(accent);
    const id = `team-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const code = `T${String(nextNum).padStart(2, '0')}`.slice(0, 3);
    const newTeam: TeamConfig = {
      ...palette,
      id,
      code,
      index: teams.length,
      name: `Custom F1 Team ${nextNum}`,
      backdropText: `TEAM ${nextNum}`,
      countryCode: 'GBR',
      logoDataUrl: null,
      carSpeed: DEFAULT_CAR_SPEED,
      drivers: [
        {
          id: `${id}-drv1`,
          name: 'Driver 1',
          shortCode: 'DR1',
          number: String((nextNum * 2 + 7) % 99 || 11),
          countryCode: 'GBR',
          driverSkill: 7.5,
        },
        {
          id: `${id}-drv2`,
          name: 'Driver 2',
          shortCode: 'DR2',
          number: String((nextNum * 2 + 8) % 99 || 12),
          countryCode: 'ITA',
          driverSkill: DEFAULT_DRIVER_SKILL,
        },
      ],
    };
    onAddTeam(newTeam);
    setSelectedTeamId(newTeam.id);
  };

  const patchSelectedTeam = (patch: Partial<TeamConfig>) => {
    if (!selectedTeam) return;
    let next: TeamConfig = { ...selectedTeam, ...patch };
    if (patch.accentHex && patch.accentHex !== selectedTeam.accentHex) {
      const palette = deriveTeamPaletteFromAccent(patch.accentHex);
      next = { ...next, ...palette, accentHex: palette.accentHex };
    }
    onUpdateTeam(next);
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !file.type.startsWith('image/')) return;
    try {
      const dataUrl = await logoFileToDataUrl(file);
      patchSelectedTeam({ logoDataUrl: dataUrl });
    } catch {
      // Ignore invalid image
    }
  };

  const handleAddDriver = () => {
    if (!selectedTeam) return;
    const nextSeat = selectedTeam.drivers.length + 1;
    const newDriver: DriverProfile = {
      id: `drv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `Driver ${nextSeat}`,
      shortCode: `DR${Math.min(9, nextSeat)}`,
      number: String(10 + nextSeat),
      countryCode: selectedTeam.countryCode || 'GBR',
      driverSkill: DEFAULT_DRIVER_SKILL,
    };
    patchSelectedTeam({
      drivers: [...selectedTeam.drivers, newDriver],
    });
  };

  const handlePatchDriver = (driverId: string, patch: Partial<DriverProfile>) => {
    if (!selectedTeam) return;
    patchSelectedTeam({
      drivers: selectedTeam.drivers.map((d) =>
        d.id === driverId ? { ...d, ...patch } : d
      ),
    });
  };

  const handleDeleteDriver = (driverId: string) => {
    if (!selectedTeam) return;
    patchSelectedTeam({
      drivers: selectedTeam.drivers.filter((d) => d.id !== driverId),
    });
  };

  const handleReorderDriver = (fromIdx: number, toIdx: number) => {
    if (!selectedTeam) return;
    const list = selectedTeam.drivers;
    if (
      fromIdx === toIdx ||
      fromIdx < 0 ||
      toIdx < 0 ||
      fromIdx >= list.length ||
      toIdx >= list.length
    ) {
      return;
    }
    const next = [...list];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    patchSelectedTeam({ drivers: next });
  };

  const handleExportDefaultConfig = () => {
    const exportedTeams = teams.map((t) => ({
      id: t.id,
      name: t.name,
      code: t.code,
      backdropText: t.backdropText,
      accentHex: t.accentHex,
      countryCode: t.countryCode,
      carSpeed: clampRating0To10(t.carSpeed, DEFAULT_CAR_SPEED),
      drivers: t.drivers.map((d) => ({
        id: d.id,
        name: d.name,
        shortCode: deriveDriverShortCode(d.name, d.shortCode),
        number: d.number,
        countryCode: d.countryCode,
        driverSkill: clampRating0To10(d.driverSkill, DEFAULT_DRIVER_SKILL),
      })),
    }));

    const builtinLiveries = teams.flatMap((t) => {
      const list = liveriesByTeam[t.id] ?? [];
      return list
        .filter(
          (item) =>
            !item.isCustom &&
            !(typeof item.url === 'string' && item.url.startsWith('data:'))
        )
        .map((item) => ({
          id: item.id,
          teamId: item.teamId,
          name: item.name,
          driverId: item.driverId ?? null,
        }));
    });

    const payload = {
      exportedAt: new Date().toISOString(),
      teams: exportedTeams,
      builtinLiveries,
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'teams-config.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    setExportDone(true);
    window.setTimeout(() => setExportDone(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-6 backdrop-blur-md"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`flex h-[88vh] max-h-[820px] w-full flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#070a0f]/95 text-white shadow-[0_24px_80px_rgba(0,0,0,0.85)] backdrop-blur-2xl transition-all duration-200 ${
          isSingleTeamFocused ? 'max-w-3xl' : 'max-w-5xl'
        }`}
      >
        {/* ==================== MODAL HEADER ==================== */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-white/[0.02] px-5 py-4">
          <div className="flex items-center gap-3">
            {isSingleTeamFocused && selectedTeam ? (
              <TeamLogoBadge team={selectedTeam} size="md" />
            ) : (
              <div
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-white/5"
                style={
                  selectedTeam
                    ? {
                        borderColor: `${selectedTeam.accentHex}66`,
                        boxShadow: `0 0 16px ${selectedTeam.accentHex}28`,
                      }
                    : undefined
                }
              >
                <Shield
                  className="h-4 w-4"
                  style={{ color: selectedTeam?.accentHex ?? '#00D2BE' }}
                />
              </div>
            )}

            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                {isSingleTeamFocused && selectedTeam ? (
                  <>
                    <h2 className="font-display text-sm sm:text-base font-bold tracking-[0.14em] text-white">
                      管理当前车队 · {selectedTeam.name}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setViewMode('all')}
                      className="flex items-center gap-1 rounded-full border border-white/18 bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-white/75 transition hover:border-white/40 hover:bg-white/15 hover:text-white cursor-pointer"
                    >
                      <ArrowLeft className="h-3 w-3" />
                      <span>
                        返回全部车队 ({teams.length}/{MAX_TEAMS})
                      </span>
                    </button>
                  </>
                ) : (
                  <>
                    <h2 className="font-display text-sm sm:text-base font-bold tracking-[0.16em] text-white">
                      车队列表 ({teams.length} / {MAX_TEAMS})
                    </h2>
                    {!canAddTeam && (
                      <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-2.5 py-0.5 font-tech text-[10px] font-semibold tracking-wider text-amber-300">
                        已达上限 {MAX_TEAMS} 支
                      </span>
                    )}
                  </>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-white/45">
                {isSingleTeamFocused
                  ? '修改后车库内名称、主题色灯光、队徽、国籍与涂装车手下拉列表实时生效并自动存入 IndexedDB'
                  : '编辑车队档案、队徽、主题色灯光及车手席位 · 全量自动持久化至浏览器 IndexedDB'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {!isSingleTeamFocused && (
              <button
                type="button"
                disabled={!canAddTeam}
                onClick={handleCreateTeam}
                title={
                  canAddTeam
                    ? '新增一支自定义 F1 车队'
                    : `已达上限 ${MAX_TEAMS} 支，无法继续新增`
                }
                className={`flex h-9 items-center gap-1.5 rounded-full border px-4 text-xs font-semibold tracking-wider transition ${
                  canAddTeam
                    ? 'border-white/25 bg-white/12 text-white hover:border-white/55 hover:bg-white/20 cursor-pointer'
                    : 'border-white/10 bg-white/[0.03] text-white/30 cursor-not-allowed'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>添加车队</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-white/12 bg-white/5 text-white/70 transition hover:border-white/35 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Abnormal > 20 teams retention banner (never silently deletes user data!) */}
        {(overLimitDetected || teams.length > MAX_TEAMS) && (
          <div className="flex items-center gap-2.5 border-b border-amber-400/25 bg-amber-950/45 px-5 py-2 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              检测到 IndexedDB 中已有 <strong>{teams.length}</strong> 支车队（超过系统上限 {MAX_TEAMS} 支）。系统已完整保留您的全部车队数据，未做任何静默删除，当前仅限制继续新增。
            </span>
          </div>
        )}

        {/* ==================== MASTER - DETAIL BODY ==================== */}
        <div className="flex flex-1 flex-col md:flex-row min-h-0 overflow-hidden">
          {/* Left Column: Scrollable Team Roster (Hidden in Single-Car Focused Mode) */}
          {!isSingleTeamFocused && (
            <div className="w-full md:w-[275px] shrink-0 border-b md:border-b-0 md:border-r border-white/10 bg-black/30 overflow-y-auto max-h-[210px] md:max-h-none p-3 space-y-1.5">
              {teams.map((t, idx) => {
                const isSel = selectedTeam?.id === t.id;
                const isShowroomCurrent = activeTeamId === t.id;
                return (
                  <div
                    key={t.id}
                    onClick={() => setSelectedTeamId(t.id)}
                    className={`group flex items-center gap-2.5 rounded-2xl border p-2 transition cursor-pointer ${
                      isSel
                        ? 'bg-white/12 text-white'
                        : 'border-transparent bg-white/[0.025] text-white/75 hover:border-white/12 hover:bg-white/[0.06] hover:text-white'
                    }`}
                    style={
                      isSel
                        ? {
                            borderColor: `${t.accentHex}99`,
                            boxShadow: `0 0 18px ${t.accentHex}24`,
                          }
                        : undefined
                    }
                  >
                    <TeamLogoBadge team={t} size="md" />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] text-white/40 tabular-nums">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="truncate text-xs font-semibold">
                          {t.name}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 font-tech text-[10px] text-white/45">
                        <span
                          className="rounded px-1 py-0.2 font-display text-[9px] font-bold"
                          style={{
                            backgroundColor: `${t.accentHex}28`,
                            color: t.accentHex,
                          }}
                        >
                          {t.code}
                        </span>
                        <span>{formatCountryShort(t.countryCode)}</span>
                        <span>·</span>
                        <span>{t.drivers.length} 车手</span>
                        <span>·</span>
                        <span className="text-white/65 tabular-nums">
                          ⚡{clampRating0To10(t.carSpeed, DEFAULT_CAR_SPEED).toFixed(1)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title={
                          isShowroomCurrent
                            ? '当前展厅展示中'
                            : '在展厅轮播中定位到此车队'
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          onJumpToTeamId(t.id);
                        }}
                        className={`flex h-7 w-7 items-center justify-center rounded-lg border transition cursor-pointer ${
                          isShowroomCurrent
                            ? 'border-white/30 bg-white/15 text-white'
                            : 'border-transparent text-white/35 opacity-70 hover:border-white/20 hover:bg-white/10 hover:text-white group-hover:opacity-100'
                        }`}
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        disabled={!canDeleteTeam}
                        title={
                          canDeleteTeam
                            ? `删除 ${t.name}`
                            : '至少保留 1 支车队'
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!canDeleteTeam) return;
                          onDeleteTeam(t.id);
                        }}
                        className={`flex h-7 w-7 items-center justify-center rounded-lg border border-transparent transition ${
                          canDeleteTeam
                            ? 'text-white/35 hover:border-red-400/40 hover:bg-red-500/15 hover:text-red-300 cursor-pointer'
                            : 'text-white/15 cursor-not-allowed'
                        }`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Right Column: Team Profile & Driver Lineup Editor */}
          {selectedTeam && (
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
              {/* ==================== SECTION 1: TEAM DOSSIER (车队档案) ==================== */}
              <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <div className="flex items-center gap-2">
                    <Palette
                      className="h-4 w-4"
                      style={{ color: selectedTeam.accentHex }}
                    />
                    <h3 className="font-display text-xs sm:text-sm font-bold tracking-[0.15em] uppercase">
                      1 · 车队档案
                    </h3>
                  </div>
                  <span className="font-tech text-[10px] tracking-widest text-white/40 uppercase">
                    TEAM DOSSIER
                  </span>
                </div>

                {/* Crest / Team Icon Upload Row */}
                <div className="flex flex-wrap items-center gap-4 rounded-xl border border-white/10 bg-black/35 p-3.5">
                  <TeamLogoBadge team={selectedTeam} size="lg" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-white/90">
                      车队队徽图标
                    </div>
                    <div className="mt-0.5 text-[11px] text-white/45">
                      支持 PNG / SVG / JPG / WEBP（自动缩放转存 IndexedDB；未上传时显示首字母专属徽章）
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={handleLogoUpload}
                    />
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      className="flex h-8 items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 text-xs font-medium text-white transition hover:border-white/45 hover:bg-white/18 cursor-pointer"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>上传队徽</span>
                    </button>
                    {selectedTeam.logoDataUrl && (
                      <button
                        type="button"
                        onClick={() => patchSelectedTeam({ logoDataUrl: null })}
                        className="flex h-8 items-center gap-1 rounded-lg border border-white/12 bg-white/5 px-2.5 text-xs text-white/65 transition hover:border-red-400/40 hover:text-red-300 cursor-pointer"
                      >
                        清除
                      </button>
                    )}
                  </div>
                </div>

                {/* Text Fields Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-white/70">
                      车队全称
                    </label>
                    <input
                      type="text"
                      value={selectedTeam.name}
                      maxLength={40}
                      onChange={(e) => patchSelectedTeam({ name: e.target.value })}
                      placeholder="例如 Mercedes-AMG Petronas"
                      className="w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 text-xs text-white outline-none transition focus:border-white/45"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-white/70">
                        3 字母简称 (排名榜)
                      </label>
                      <input
                        type="text"
                        value={selectedTeam.code}
                        maxLength={3}
                        onChange={(e) =>
                          patchSelectedTeam({
                            code: e.target.value.toUpperCase().slice(0, 3),
                          })
                        }
                        placeholder="MER"
                        className="w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 font-display text-xs font-bold uppercase tracking-wider text-white outline-none transition focus:border-white/45"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-white/70">
                        车队国籍
                      </label>
                      <select
                        value={
                          COUNTRY_OPTIONS.some(
                            (c) => c.code === selectedTeam.countryCode
                          )
                            ? selectedTeam.countryCode
                            : 'GBR'
                        }
                        onChange={(e) =>
                          patchSelectedTeam({ countryCode: e.target.value })
                        }
                        className="w-full rounded-xl border border-white/15 bg-[#0b0f16] px-2.5 py-2 text-xs text-white outline-none transition focus:border-white/45 cursor-pointer"
                      >
                        {COUNTRY_OPTIONS.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.flag} {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-white/70">
                      展厅背景超大字母
                    </label>
                    <input
                      type="text"
                      value={selectedTeam.backdropText}
                      maxLength={18}
                      onChange={(e) =>
                        patchSelectedTeam({
                          backdropText: e.target.value.toUpperCase(),
                        })
                      }
                      placeholder="MERCEDES"
                      className="w-full rounded-xl border border-white/15 bg-black/50 px-3 py-2 font-display text-xs font-bold uppercase tracking-widest text-white outline-none transition focus:border-white/45"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-white/70">
                      主题色 (联动展厅灯光与赛道霓虹色)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={selectedTeam.accentHex}
                        onChange={(e) =>
                          patchSelectedTeam({
                            accentHex: e.target.value.toUpperCase(),
                          })
                        }
                        className="h-9 w-11 shrink-0 cursor-pointer rounded-lg border border-white/20 bg-black/50 p-0.5"
                      />
                      <input
                        type="text"
                        value={selectedTeam.accentHex}
                        maxLength={7}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (/^#[0-9A-Fa-f]{6}$/.test(v)) {
                            patchSelectedTeam({ accentHex: v.toUpperCase() });
                          }
                        }}
                        className="w-24 rounded-xl border border-white/15 bg-black/50 px-2.5 py-2 font-mono text-xs uppercase text-white outline-none focus:border-white/45"
                      />
                      <div className="flex flex-wrap items-center gap-1">
                        {PRESET_SWATCHES.slice(0, 6).map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => patchSelectedTeam({ accentHex: hex })}
                            className="h-5 w-5 rounded-full border border-white/25 transition hover:scale-110 cursor-pointer"
                            style={{ backgroundColor: hex }}
                            title={hex}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Team Hardware Performance Slider: 车队速度 (0-10) */}
                {(() => {
                  const carSpeedVal = clampRating0To10(
                    selectedTeam.carSpeed,
                    DEFAULT_CAR_SPEED
                  );
                  const carSpeedPct = (carSpeedVal / 10) * 100;
                  const tierLabel = getCarSpeedTierLabel(carSpeedVal);
                  return (
                    <div className="rounded-xl border border-white/12 bg-black/45 p-3.5 backdrop-blur-md">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Gauge
                            className="h-4 w-4 shrink-0"
                            style={{ color: selectedTeam.accentHex }}
                          />
                          <div>
                            <div className="text-xs font-semibold text-white">
                              车队速度 (0–10)
                            </div>
                            <div className="text-[10px] text-white/45">
                              按比例驱动正赛 AI 直道极速、DRS/尾流上限、出弯牵引与弯道抓地力
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className="rounded-full border px-2.5 py-0.5 font-tech text-[10px] font-semibold tracking-wider"
                            style={{
                              borderColor: `${selectedTeam.accentHex}66`,
                              backgroundColor: `${selectedTeam.accentHex}1F`,
                              color: '#ffffff',
                            }}
                          >
                            {tierLabel}
                          </span>
                          <span
                            className="min-w-[54px] text-right font-display text-sm font-black tabular-nums"
                            style={{ color: selectedTeam.accentHex }}
                          >
                            {carSpeedVal.toFixed(1)}
                            <span className="ml-0.5 text-[10px] font-normal text-white/45">
                              /10
                            </span>
                          </span>
                        </div>
                      </div>

                      <div className="mt-3">
                        <input
                          type="range"
                          min={0}
                          max={10}
                          step={0.5}
                          value={carSpeedVal}
                          onChange={(e) =>
                            patchSelectedTeam({
                              carSpeed: clampRating0To10(
                                Number.parseFloat(e.target.value),
                                DEFAULT_CAR_SPEED
                              ),
                            })
                          }
                          className="h-2 w-full cursor-pointer appearance-none rounded-full outline-none"
                          style={{
                            accentColor: selectedTeam.accentHex,
                            background: `linear-gradient(90deg, ${selectedTeam.accentHex} 0%, ${selectedTeam.accentHex} ${carSpeedPct}%, rgba(255,255,255,0.12) ${carSpeedPct}%, rgba(255,255,255,0.12) 100%)`,
                          }}
                        />
                        <div className="mt-1.5 flex items-center justify-between font-tech text-[10px] text-white/45">
                          <span>0 拖拉机</span>
                          <span>5 买菜车</span>
                          <span>10 火星车</span>
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </section>

              {/* ==================== SECTION 2: DRIVER LINEUP (车手阵容) ==================== */}
              <section className="rounded-2xl border border-white/10 bg-white/[0.025] p-4 sm:p-5 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Users
                        className="h-4 w-4"
                        style={{ color: selectedTeam.accentHex }}
                      />
                      <h3 className="font-display text-xs sm:text-sm font-bold tracking-[0.15em] uppercase">
                        2 · 车手阵容 ({selectedTeam.drivers.length} 席)
                      </h3>
                    </div>
                    <p className="mt-0.5 text-[11px] text-white/40">
                      拖拽左侧手柄或点击 ↑ / ↓ 调整顺位，自动标定 1号 / 2号 / 3号车手并同步涂装列表
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddDriver}
                    className="flex h-8 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 text-xs font-medium text-white transition hover:border-white/45 hover:bg-white/18 cursor-pointer"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>新增车手</span>
                  </button>
                </div>

                {selectedTeam.drivers.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-white/15 py-6 text-center text-xs text-white/45">
                    当前暂无车手席位，点击右上角「新增车手」添加（可在涂装库中将专属涂装绑定到具体车手）
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {selectedTeam.drivers.map((drv, dIdx) => {
                      const codeVal = deriveDriverShortCode(
                        drv.name,
                        drv.shortCode
                      );
                      const isDragging = dragDriverIdx === dIdx;
                      const isDropTarget =
                        dragOverDriverIdx === dIdx &&
                        dragDriverIdx !== null &&
                        dragDriverIdx !== dIdx;
                      const seatRankLabel = `${dIdx + 1}号车手`;

                      return (
                        <div
                          key={drv.id}
                          draggable={inputFocusedDriverId !== drv.id}
                          onDragStart={(e) => {
                            setDragDriverIdx(dIdx);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', String(dIdx));
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverDriverIdx !== dIdx) {
                              setDragOverDriverIdx(dIdx);
                            }
                          }}
                          onDragLeave={() => {
                            if (dragOverDriverIdx === dIdx) {
                              setDragOverDriverIdx(null);
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            const from =
                              dragDriverIdx ??
                              Number.parseInt(
                                e.dataTransfer.getData('text/plain'),
                                10
                              );
                            if (!Number.isNaN(from)) {
                              handleReorderDriver(from, dIdx);
                            }
                            setDragDriverIdx(null);
                            setDragOverDriverIdx(null);
                          }}
                          onDragEnd={() => {
                            setDragDriverIdx(null);
                            setDragOverDriverIdx(null);
                          }}
                          className={`rounded-xl border bg-black/40 p-2.5 transition ${
                            isDragging
                              ? 'opacity-45 scale-[0.99] border-white/30'
                              : isDropTarget
                              ? 'border-white/60 bg-white/[0.08]'
                              : 'border-white/10 hover:border-white/20'
                          }`}
                          style={
                            isDropTarget
                              ? {
                                  borderColor: selectedTeam.accentHex,
                                  boxShadow: `0 0 16px ${selectedTeam.accentHex}33`,
                                }
                              : undefined
                          }
                        >
                          {/* Top Sub-Header: Drag Handle + "1号车手 / 2号车手 / 3号车手..." Badge + Up/Down Fallback + Delete */}
                          <div className="mb-2 flex items-center justify-between border-b border-white/8 pb-1.5">
                            <div className="flex items-center gap-2">
                              <span
                                title="按住上下拖拽调整车手顺位"
                                className="flex h-6 w-5 items-center justify-center rounded text-white/40 hover:bg-white/10 hover:text-white cursor-grab active:cursor-grabbing"
                              >
                                <GripVertical className="h-3.5 w-3.5" />
                              </span>

                              <span
                                className="rounded-full border px-2.5 py-0.5 font-tech text-[10px] font-bold tracking-wider"
                                style={
                                  dIdx === 0
                                    ? {
                                        borderColor: `${selectedTeam.accentHex}99`,
                                        backgroundColor: `${selectedTeam.accentHex}28`,
                                        color: '#ffffff',
                                      }
                                    : dIdx === 1
                                    ? {
                                        borderColor: 'rgba(255,255,255,0.22)',
                                        backgroundColor: 'rgba(255,255,255,0.08)',
                                        color: 'rgba(255,255,255,0.9)',
                                      }
                                    : {
                                        borderColor: 'rgba(255,255,255,0.12)',
                                        backgroundColor: 'rgba(255,255,255,0.03)',
                                        color: 'rgba(255,255,255,0.65)',
                                      }
                                }
                              >
                                {seatRankLabel}
                              </span>

                              <span
                                className="font-display text-xs font-black italic"
                                style={{ color: selectedTeam.accentHex }}
                              >
                                #{drv.number || dIdx + 1} · {codeVal}
                              </span>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={dIdx === 0}
                                title="上移顺位"
                                onClick={() => handleReorderDriver(dIdx, dIdx - 1)}
                                className={`flex h-6 w-6 items-center justify-center rounded-md border border-transparent transition ${
                                  dIdx > 0
                                    ? 'text-white/55 hover:border-white/20 hover:bg-white/10 hover:text-white cursor-pointer'
                                    : 'text-white/15 cursor-not-allowed'
                                }`}
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={dIdx === selectedTeam.drivers.length - 1}
                                title="下移顺位"
                                onClick={() => handleReorderDriver(dIdx, dIdx + 1)}
                                className={`flex h-6 w-6 items-center justify-center rounded-md border border-transparent transition ${
                                  dIdx < selectedTeam.drivers.length - 1
                                    ? 'text-white/55 hover:border-white/20 hover:bg-white/10 hover:text-white cursor-pointer'
                                    : 'text-white/15 cursor-not-allowed'
                                }`}
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                title="移除该车手席位"
                                onClick={() => handleDeleteDriver(drv.id)}
                                className="ml-1 flex h-6 w-6 items-center justify-center rounded-md border border-transparent text-white/40 transition hover:border-red-400/40 hover:bg-red-500/15 hover:text-red-300 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Fields Row: Car Number + 3-Letter ShortCode + English Name + Country */}
                          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                            <div className="w-16 shrink-0">
                              <label className="mb-0.5 block text-[9px] text-white/40">
                                车号
                              </label>
                              <input
                                type="text"
                                value={drv.number}
                                maxLength={3}
                                onFocus={() => setInputFocusedDriverId(drv.id)}
                                onBlur={() => setInputFocusedDriverId(null)}
                                onChange={(e) =>
                                  handlePatchDriver(drv.id, {
                                    number: e.target.value
                                      .replace(/[^0-9A-Za-z]/g, '')
                                      .slice(0, 3),
                                  })
                                }
                                placeholder="24"
                                className="w-full rounded-lg border border-white/12 bg-black/55 px-2 py-1 font-display text-xs font-bold text-white outline-none focus:border-white/40"
                              />
                            </div>

                            <div className="w-20 shrink-0">
                              <label className="mb-0.5 block text-[9px] text-white/40">
                                3字母简称
                              </label>
                              <input
                                type="text"
                                value={drv.shortCode ?? codeVal}
                                maxLength={3}
                                onFocus={() => setInputFocusedDriverId(drv.id)}
                                onBlur={() => setInputFocusedDriverId(null)}
                                onChange={(e) =>
                                  handlePatchDriver(drv.id, {
                                    shortCode: e.target.value
                                      .replace(/[^A-Za-z0-9]/g, '')
                                      .toUpperCase()
                                      .slice(0, 3),
                                  })
                                }
                                placeholder="ZHO"
                                className="w-full rounded-lg border border-white/12 bg-black/55 px-2 py-1 font-display text-xs font-bold uppercase tracking-wider text-white outline-none focus:border-white/40"
                              />
                            </div>

                            <div className="min-w-[140px] flex-1">
                              <label className="mb-0.5 block text-[9px] text-white/40">
                                车手英文全名
                              </label>
                              <input
                                type="text"
                                value={drv.name}
                                maxLength={40}
                                onFocus={() => setInputFocusedDriverId(drv.id)}
                                onBlur={() => setInputFocusedDriverId(null)}
                                onChange={(e) =>
                                  handlePatchDriver(drv.id, { name: e.target.value })
                                }
                                placeholder="e.g. Guanyu Zhou"
                                className="w-full rounded-lg border border-white/12 bg-black/55 px-2.5 py-1 text-xs text-white outline-none focus:border-white/40"
                              />
                            </div>

                            <div className="w-32 shrink-0">
                              <label className="mb-0.5 block text-[9px] text-white/40">
                                国籍
                              </label>
                              <select
                                value={
                                  COUNTRY_OPTIONS.some(
                                    (c) => c.code === drv.countryCode
                                  )
                                    ? drv.countryCode
                                    : 'GBR'
                                }
                                onFocus={() => setInputFocusedDriverId(drv.id)}
                                onBlur={() => setInputFocusedDriverId(null)}
                                onChange={(e) =>
                                  handlePatchDriver(drv.id, {
                                    countryCode: e.target.value,
                                  })
                                }
                                className="w-full rounded-lg border border-white/12 bg-[#0b0f16] px-2 py-1 text-xs text-white outline-none focus:border-white/40 cursor-pointer"
                              >
                                {COUNTRY_OPTIONS.map((c) => (
                                  <option key={c.code} value={c.code}>
                                    {c.flag} {c.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          {/* Driver Skill & Aggression Slider: 车手水平 (0-10) */}
                          {(() => {
                            const skillVal = clampRating0To10(
                              drv.driverSkill,
                              DEFAULT_DRIVER_SKILL
                            );
                            const skillPct = (skillVal / 10) * 100;
                            const skillTier = getDriverSkillTierLabel(skillVal);
                            return (
                              <div
                                draggable={true}
                                onDragStart={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                }}
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  setInputFocusedDriverId(drv.id);
                                }}
                                onPointerUp={() => setInputFocusedDriverId(null)}
                                onPointerCancel={() =>
                                  setInputFocusedDriverId(null)
                                }
                                className="mt-2.5 flex flex-wrap sm:flex-nowrap items-center gap-2.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2 backdrop-blur-sm"
                              >
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className="text-[11px] font-medium text-white/85">
                                    车手水平 (0–10)
                                  </span>
                                  <span className="rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.2 font-tech text-[9px] text-white/70">
                                    {skillTier}
                                  </span>
                                </div>

                                <div className="min-w-[140px] flex-1 flex items-center gap-2">
                                  <input
                                    type="range"
                                    min={0}
                                    max={10}
                                    step={0.5}
                                    value={skillVal}
                                    onFocus={() => setInputFocusedDriverId(drv.id)}
                                    onBlur={() => setInputFocusedDriverId(null)}
                                    onMouseDown={(e) => {
                                      e.stopPropagation();
                                      setInputFocusedDriverId(drv.id);
                                    }}
                                    onMouseUp={() => setInputFocusedDriverId(null)}
                                    onTouchStart={(e) => {
                                      e.stopPropagation();
                                      setInputFocusedDriverId(drv.id);
                                    }}
                                    onTouchEnd={() => setInputFocusedDriverId(null)}
                                    onChange={(e) =>
                                      handlePatchDriver(drv.id, {
                                        driverSkill: clampRating0To10(
                                          Number.parseFloat(e.target.value),
                                          DEFAULT_DRIVER_SKILL
                                        ),
                                      })
                                    }
                                    className="h-1.5 w-full cursor-pointer appearance-none rounded-full outline-none"
                                    style={{
                                      accentColor: selectedTeam.accentHex,
                                      background: `linear-gradient(90deg, ${selectedTeam.accentHex} 0%, ${selectedTeam.accentHex} ${skillPct}%, rgba(255,255,255,0.13) ${skillPct}%, rgba(255,255,255,0.13) 100%)`,
                                    }}
                                  />
                                </div>

                                <span
                                  className="w-12 shrink-0 text-right font-display text-xs font-black tabular-nums"
                                  style={{ color: selectedTeam.accentHex }}
                                >
                                  {skillVal.toFixed(1)}
                                  <span className="text-[9px] font-normal text-white/40">
                                    /10
                                  </span>
                                </span>
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>

        {/* ==================== MODAL FOOTER ==================== */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-black/45 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onSyncDefaultDrivers();
                setDriverSyncDone(true);
              }}
              title="仅将内置车队的车手阵容更新为最新默认名单，100% 保留您已上传的自定义涂装、队徽与新增车队"
              className="flex h-8 items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-500/10 px-3.5 text-xs text-emerald-200 transition hover:border-emerald-400/65 hover:bg-emerald-500/20 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>
                {driverSyncDone
                  ? '已同步最新默认车手（涂装已保留）'
                  : '同步默认车手（保留已上传涂装）'}
              </span>
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3.5 text-xs text-white/70 transition hover:border-red-400/45 hover:bg-red-500/10 hover:text-red-200 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>恢复默认车队</span>
              </button>
            ) : (
              <div className="flex items-center gap-2 rounded-full border border-red-500/45 bg-red-950/60 px-3 py-1">
                <span className="text-[11px] text-red-200">
                  确认重置全部车队与涂装为出厂默认？
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmReset(false);
                    onResetDefaults();
                  }}
                  className="rounded-full bg-red-500 px-2.5 py-0.5 text-[11px] font-bold text-white hover:bg-red-400 cursor-pointer"
                >
                  确认重置
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="text-[11px] text-white/60 hover:text-white cursor-pointer"
                >
                  取消
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleExportDefaultConfig}
              title="导出当前全部车队、车手评分及内置涂装绑定关系为 teams-config.json（自动过滤用户上传的 base64 大图）"
              className="flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-3 text-xs text-white/75 backdrop-blur-md transition hover:border-white/35 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{exportDone ? '已导出 JSON' : '导出默认配置'}</span>
            </button>

            <span className="hidden lg:flex items-center gap-1.5 font-tech text-[10px] tracking-wider text-emerald-300/70">
              <Database className="h-3 w-3" />
              <span>IndexedDB 实时保存</span>
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-9 items-center gap-1.5 rounded-full px-5 text-xs font-bold tracking-wider text-black transition hover:brightness-110 cursor-pointer"
            style={{ backgroundColor: selectedTeam?.accentHex ?? '#00D2BE' }}
          >
            <Check className="h-3.5 w-3.5" />
            <span>完成</span>
          </button>
        </div>
      </div>
    </div>
  );
};
