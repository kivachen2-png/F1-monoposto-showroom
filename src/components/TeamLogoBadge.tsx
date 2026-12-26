import React from 'react';
import { TeamConfig } from '../data/teams';

interface TeamLogoBadgeProps {
  team: Pick<TeamConfig, 'name' | 'code' | 'accentHex' | 'logoDataUrl'>;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

/**
 * Displays a team's uploaded crest icon (logoDataUrl) or a sleek initial monogram badge
 * accented with the team's signature color when no icon is uploaded.
 */
export const TeamLogoBadge: React.FC<TeamLogoBadgeProps> = ({
  team,
  size = 'md',
  className = '',
}) => {
  const dims =
    size === 'sm'
      ? 'h-6 w-6 rounded-md text-[10px]'
      : size === 'lg'
      ? 'h-12 w-12 rounded-xl text-base'
      : 'h-8 w-8 rounded-lg text-xs';

  const initial =
    (team.name?.trim()[0] || team.code?.trim()[0] || 'F').toUpperCase();

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden border font-display font-black tracking-wider select-none ${dims} ${className}`}
      style={{
        borderColor: `${team.accentHex}77`,
        backgroundColor: team.logoDataUrl ? 'rgba(6, 9, 14, 0.85)' : `${team.accentHex}22`,
        boxShadow: `0 0 12px ${team.accentHex}26, inset 0 0 8px ${team.accentHex}18`,
        color: '#ffffff',
      }}
    >
      {team.logoDataUrl ? (
        <img
          src={team.logoDataUrl}
          alt={team.name}
          className="h-full w-full object-contain p-0.5"
        />
      ) : (
        <span style={{ color: team.accentHex }}>{initial}</span>
      )}
    </div>
  );
};
