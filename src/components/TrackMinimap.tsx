import React, { useMemo } from 'react';
import { RaceStandingEntry, TrackId } from '../types';
import { TRACK_CIRCUITS, getComplementaryHex } from '../track/circuitData';

interface TrackMinimapProps {
  trackId: TrackId;
  carX: number;
  carZ: number;
  carHeading: number;
  teamAccentHex: string;
  standings?: RaceStandingEntry[];
  compact?: boolean;
}

/**
 * Translucent glassmorphic F1 circuit minimap showing the full closed track outline,
 * start/finish marker, AI team dots in Race Mode, and a real-time directional marker for the player.
 */
export const TrackMinimap: React.FC<TrackMinimapProps> = ({
  trackId,
  carX,
  carZ,
  carHeading,
  teamAccentHex,
  standings,
  compact = false,
}) => {
  const circuit = TRACK_CIRCUITS[trackId];
  const lineHex = useMemo(
    () => getComplementaryHex(teamAccentHex),
    [teamAccentHex]
  );

  const { sx, sy } = circuit.worldToSvg(carX, carZ);
  // Unified top-down mapping (+X right, +Z down, -Z up):
  // heading = atan2(tx, tz) -> SVG clockwise rotation from UP (-Z) is 180 - headingDeg
  const rotDeg = 180 - (carHeading * 180) / Math.PI;

  return (
    <div
      className={`pointer-events-none flex flex-col items-center rounded-2xl border border-white/15 bg-[#070a0f]/75 ${
        compact ? 'hud-ls-minimap-card p-2 w-[142px] sm:w-[158px]' : 'p-2.5'
      } backdrop-blur-xl shadow-2xl`}
    >
      <div className="mb-0.5 flex w-full items-center justify-between gap-1 px-0.5 font-tech text-[8.5px] tracking-[0.14em] text-white/60 uppercase">
        <span className="truncate">{circuit.shortName}</span>
        <span className="shrink-0" style={{ color: lineHex }}>
          {standings && standings.length > 0 ? `${standings.length}C` : 'DRS'}
        </span>
      </div>
      <svg
        viewBox="0 0 100 100"
        className={`${
          compact
            ? 'hud-ls-minimap-svg h-24 w-24 sm:h-[108px] sm:w-[108px]'
            : 'h-32 w-32 sm:h-36 sm:w-36'
        } overflow-visible`}
      >
        {/* Outer soft glow stroke */}
        <path
          d={circuit.svgPath}
          fill="none"
          stroke={lineHex}
          strokeWidth="3.6"
          strokeOpacity="0.22"
          strokeLinejoin="round"
        />
        {/* Crisp main circuit path */}
        <path
          d={circuit.svgPath}
          fill="none"
          stroke={lineHex}
          strokeWidth="1.7"
          strokeLinejoin="round"
        />

        {/* Start / Finish line marker perpendicular to track tangent */}
        <line
          x1={circuit.startSvgX - 3.5}
          y1={circuit.startSvgY}
          x2={circuit.startSvgX + 3.5}
          y2={circuit.startSvgY}
          transform={`rotate(${circuit.startSvgAngleDeg.toFixed(1)}, ${circuit.startSvgX.toFixed(2)}, ${circuit.startSvgY.toFixed(2)})`}
          stroke="#ffffff"
          strokeWidth="1.8"
          strokeLinecap="round"
        />

        {/* AI rival car dots in 12-Car / 24-Car Race Mode */}
        {standings &&
          standings.map((entry) => {
            if (entry.isPlayer) return null;
            const pos = circuit.worldToSvg(entry.x, entry.z);
            return (
              <circle
                key={entry.id}
                cx={pos.sx.toFixed(2)}
                cy={pos.sy.toFixed(2)}
                r={standings.length > 12 ? '2.1' : '2.4'}
                fill={entry.accentHex}
                stroke="#05070b"
                strokeWidth="0.7"
              />
            );
          })}

        {/* Real-time player car directional marker (always drawn on top) */}
        <g transform={`translate(${sx.toFixed(2)}, ${sy.toFixed(2)}) rotate(${rotDeg.toFixed(1)})`}>
          <circle
            r="4.4"
            fill={teamAccentHex}
            fillOpacity="0.36"
          />
          <polygon
            points="0,-4.2 2.9,3.3 0,1.8 -2.9,3.3"
            fill="#ffffff"
            stroke={teamAccentHex}
            strokeWidth="0.95"
          />
        </g>
      </svg>
    </div>
  );
};
