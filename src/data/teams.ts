export {
  COUNTRY_OPTIONS,
  DEFAULT_TEAMS,
  MAX_TEAMS,
  cloneDefaultTeams,
  deriveDriverShortCode,
  deriveTeamPaletteFromAccent,
  formatCountryShort,
  formatDriverTag,
  getCountryFlag,
} from './defaultTeams';
export type {
  CountryOption,
  TeamConfig,
  TeamVisualPalette,
} from './defaultTeams';

import { DEFAULT_TEAMS } from './defaultTeams';

export const TEAMS = DEFAULT_TEAMS;

/**
 * Dynamically wraps any unbounded Coverflow virtual index into [0, teamCount - 1].
 */
export function wrapTeamIndex(idx: number, teamCount = DEFAULT_TEAMS.length): number {
  const n = Math.max(1, teamCount);
  return ((idx % n) + n) % n;
}
