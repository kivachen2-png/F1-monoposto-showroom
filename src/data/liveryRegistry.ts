import { DEFAULT_BUILTIN_LIVERY_DRIVERS, DEFAULT_TEAMS } from './defaultTeams';
import { LiveryItem } from '../types';

/**
 * Automatically scan all livery images inside src/assets/liveries/<teamId>/
 * supporting both lowercase and uppercase image extensions.
 */
const scannedModules = import.meta.glob(
  '/src/assets/liveries/**/*.{png,jpg,jpeg,webp,PNG,JPG,JPEG,WEBP}',
  { eager: true, import: 'default' }
) as Record<string, string>;

export const SCANNED_LIVERY_URL_BY_KEY: Record<string, string> = {
  ...scannedModules,
};

function buildTeamLiveryRegistry(): Record<string, LiveryItem[]> {
  const groupedPaths: Record<string, { path: string; url: string; filename: string }[]> = {};

  for (const team of DEFAULT_TEAMS) {
    groupedPaths[team.id] = [];
  }

  for (const [fullPath, resolvedUrl] of Object.entries(scannedModules)) {
    const match = fullPath.match(/\/src\/assets\/liveries\/([^/]+)\/(.+)$/i);
    if (!match) continue;
    const teamId = match[1].toLowerCase();
    const rawFile = match[2];
    const filename = rawFile.replace(/\.[^/.]+$/, '');

    if (!groupedPaths[teamId]) {
      groupedPaths[teamId] = [];
    }
    groupedPaths[teamId].push({
      path: fullPath,
      url: resolvedUrl,
      filename,
    });
  }

  const registry: Record<string, LiveryItem[]> = {};

  for (const [teamId, entries] of Object.entries(groupedPaths)) {
    entries.sort((a, b) =>
      a.filename.localeCompare(b.filename, undefined, {
        numeric: true,
        sensitivity: 'base',
      })
    );

    registry[teamId] = entries.map((entry, idx) => ({
      id: entry.path,
      teamId,
      url: entry.url,
      name: `涂装 ${idx + 1}`,
      filename: entry.filename,
      driverId: DEFAULT_BUILTIN_LIVERY_DRIVERS[entry.path] ?? null,
      builtinKey: entry.path,
      isCustom: false,
    }));
  }

  return registry;
}

export const TEAM_SCANNED_LIVERIES: Record<string, LiveryItem[]> =
  buildTeamLiveryRegistry();

export function cloneDefaultLiveriesByTeam(): Record<string, LiveryItem[]> {
  const copy: Record<string, LiveryItem[]> = {};
  for (const [teamId, list] of Object.entries(TEAM_SCANNED_LIVERIES)) {
    copy[teamId] = list.map((item) => ({ ...item }));
  }
  return copy;
}
