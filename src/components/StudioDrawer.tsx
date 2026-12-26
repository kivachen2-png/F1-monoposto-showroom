import React, { useRef } from 'react';
import {
  X,
  Upload,
  Sparkles,
  Grid,
  RotateCcw,
  User,
} from 'lucide-react';
import { TeamConfig } from '../data/teams';
import {
  PAINT_FINISHES,
  PaintFinish,
  TeamLiveryState,
} from '../types';

interface StudioDrawerProps {
  open: boolean;
  onClose: () => void;
  activeTeam: TeamConfig;
  activeLivery: TeamLiveryState;
  showDriver: boolean;
  onToggleDriver: () => void;
  onUploadFile: (file: File) => void;
  onSelectLiveryPreset: (url: string | null, name: string) => void;
  onChangeFinish: (finish: PaintFinish) => void;
}

export const StudioDrawer: React.FC<StudioDrawerProps> = ({
  open,
  onClose,
  activeTeam,
  activeLivery,
  showDriver,
  onToggleDriver,
  onUploadFile,
  onSelectLiveryPreset,
  onChangeFinish,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadFile(file);
      e.target.value = '';
    }
  };

  return (
    <aside
      className={`fixed top-0 right-0 z-40 h-full w-80 max-w-[90vw] border-l border-white/10 bg-[#070a0f]/94 backdrop-blur-2xl shadow-2xl transition-transform duration-300 ease-out flex flex-col ${
        open ? 'translate-x-0' : 'translate-x-full'
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <div>
          <div className="flex items-center gap-2">
            <span
              className="h-2 w-2 rounded-full"
              style={{
                backgroundColor: activeTeam.accentHex,
                boxShadow: `0 0 8px ${activeTeam.accentHex}`,
              }}
            />
            <h2 className="font-display text-xs font-bold tracking-[0.18em] text-white uppercase truncate max-w-[190px]">
              {activeTeam.backdropText} GARAGE
            </h2>
          </div>
          <p className="mt-0.5 text-[11px] text-white/45 truncate max-w-[215px]">
            {activeTeam.name} · 独立车队涂装存储
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 text-white/60 transition hover:border-white/30 hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
        {/* 1. Per-Team Livery Upload */}
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-xs font-medium tracking-wider text-white/80">
              <Upload className="h-3.5 w-3.5" style={{ color: activeTeam.accentHex }} />
              上传本车队涂装 (PNG / JPG)
            </label>
            <span className="font-tech text-[10px] text-white/40">1024×1024</span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileChange}
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="group relative flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 bg-white/[0.03] p-4 text-center transition hover:border-white/45 hover:bg-white/[0.06] cursor-pointer"
          >
            <div className="relative flex h-24 w-24 items-center justify-center overflow-hidden rounded-lg border border-white/15 bg-black/60 shadow-inner">
              {activeLivery.url ? (
                <img
                  src={activeLivery.url}
                  alt={activeLivery.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#eef1f5] to-[#d4dae3] text-[#1e293b]">
                  <span className="font-display text-[10px] font-bold tracking-widest">
                    PRIMER
                  </span>
                  <span className="mt-0.5 text-[9px] text-slate-500">素车白底</span>
                </div>
              )}
            </div>
            <div className="text-xs font-medium text-white/90 truncate max-w-full px-2">
              {activeLivery.name}
            </div>
            <div className="text-[11px] text-white/45 group-hover:text-white/70">
              仅应用到 {activeTeam.backdropText}，切换车队自动保留
            </div>
          </button>

          {/* Quick reset / UV template presets */}
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                onSelectLiveryPreset(null, '素车白底（空白基础贴图）')
              }
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-medium transition cursor-pointer ${
                activeLivery.url === null
                  ? 'border-white/45 bg-white/15 text-white'
                  : 'border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/10 hover:text-white'
              }`}
            >
              <RotateCcw className="h-3 w-3" />
              恢复素车白底
            </button>
            <button
              type="button"
              onClick={() =>
                onSelectLiveryPreset('/liveries/uv-template.png', 'Monoposto UV 网格模板')
              }
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-medium transition cursor-pointer ${
                activeLivery.url === '/liveries/uv-template.png'
                  ? 'border-white/45 bg-white/15 text-white'
                  : 'border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Grid className="h-3 w-3" />
              UV 网格校验
            </button>
          </div>
        </section>

        {/* 2. Per-Team Paint Finish */}
        <section>
          <label className="mb-2.5 flex items-center gap-1.5 text-xs font-medium tracking-wider text-white/80">
            <Sparkles className="h-3.5 w-3.5" style={{ color: activeTeam.accentHex }} />
            车漆质感（独立保存）
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(PAINT_FINISHES) as PaintFinish[]).map((key) => {
              const cfg = PAINT_FINISHES[key];
              const active = activeLivery.finish === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onChangeFinish(key)}
                  className={`rounded-lg border py-2 text-xs font-medium transition cursor-pointer ${
                    active
                      ? 'border-white bg-white text-black'
                      : 'border-white/10 bg-white/[0.03] text-white/70 hover:border-white/30 hover:text-white'
                  }`}
                >
                  {cfg.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* 3. Cockpit Driver Toggle */}
        <section>
          <div className="flex items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
            <div className="flex items-center gap-2.5">
              <User className="h-4 w-4 shrink-0" style={{ color: activeTeam.accentHex }} />
              <div>
                <div className="text-xs font-medium tracking-wider text-white/90">
                  座舱车手显示
                </div>
                <div className="text-[10px] text-white/45">
                  {showDriver ? '已坐入头盔赛车手' : '空座舱（展示桶椅与安全带）'}
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={showDriver}
              onClick={onToggleDriver}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                showDriver
                  ? 'border-white/40 bg-white/90'
                  : 'border-white/15 bg-white/10'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full transition-transform ${
                  showDriver
                    ? 'translate-x-5.5 bg-black'
                    : 'translate-x-1 bg-white/70'
                }`}
              />
            </button>
          </div>
        </section>

        {/* 4. Team Signature Lighting Info */}
        <section className="rounded-xl border border-white/10 bg-white/[0.02] p-3.5">
          <div className="text-[11px] font-medium tracking-wider text-white/75">
            专属展厅氛围配色
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            <span
              className="h-5 w-5 rounded-full border border-white/20"
              style={{ backgroundColor: activeTeam.accentHex }}
            />
            <span
              className="h-5 w-5 rounded-full border border-white/20"
              style={{ backgroundColor: activeTeam.secondaryHex }}
            />
            <span className="ml-1 font-tech text-[10px] tracking-widest text-white/45 uppercase">
              {activeTeam.accentHex} · {activeTeam.secondaryHex}
            </span>
          </div>
        </section>
      </div>

      {/* Footer note */}
      <div className="border-t border-white/10 px-5 py-3 text-[10px] leading-relaxed text-white/40">
        UV 坐标严格对齐 Monoposto 2026 标准模板分区；每支车队涂装独立缓存，切换或返回展厅后自动保留。
      </div>
    </aside>
  );
};
