import {
  clampRating0To10,
  cloneDefaultTeams,
  deriveDriverShortCode,
  deriveTeamPaletteFromAccent,
  getBuiltinDriverDefaultSkill,
  getBuiltinTeamDefaultSpeed,
  MAX_TEAMS,
  TeamConfig,
  toPureEnglishDriverName,
} from './defaultTeams';
import {
  cloneDefaultLiveriesByTeam,
  getBuiltinLiveryDefaultDriver,
  SCANNED_LIVERY_URL_BY_KEY,
  TEAM_SCANNED_LIVERIES,
} from './liveryRegistry';
import { LiveryItem, TeamLiveryState } from '../types';

const DB_NAME = 'monoposto26_garage_idb';
const DB_VERSION = 1;
const STORE_GARAGE = 'garage_kv';

const KEY_INITIALIZED = 'initialized_v1';
const KEY_TEAMS = 'teams';
const KEY_LIVERIES_BY_TEAM = 'liveries_by_team';
const KEY_ACTIVE_SELECTIONS = 'active_selections';
const LEGACY_LS_KEY = 'monoposto26_team_liveries_v2';

export interface LoadedGarageSnapshot {
  teams: TeamConfig[];
  liveriesByTeam: Record<string, LiveryItem[]>;
  activeSelections: Record<string, TeamLiveryState>;
  overLimitDetected: boolean;
}

function openGarageDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_GARAGE)) {
        db.createObjectStore(STORE_GARAGE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

async function idbGet<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_GARAGE, 'readonly');
    const store = tx.objectStore(STORE_GARAGE);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbPutMany(
  db: IDBDatabase,
  entries: [string, unknown][]
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_GARAGE, 'readwrite');
    const store = tx.objectStore(STORE_GARAGE);
    for (const [k, v] of entries) {
      store.put(v, k);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function buildDefaultActiveSelections(
  teams: TeamConfig[],
  liveriesByTeam: Record<string, LiveryItem[]>
): Record<string, TeamLiveryState> {
  const selections: Record<string, TeamLiveryState> = {};
  for (const t of teams) {
    const first = liveriesByTeam[t.id]?.[0];
    selections[t.id] = first
      ? {
          liveryId: first.id,
          url: first.url,
          name: first.name,
          finish: 'gloss',
          driverId: first.driverId ?? null,
        }
      : {
          liveryId: null,
          url: null,
          name: '素车白底（空白基础贴图）',
          finish: 'gloss',
          driverId: null,
        };
  }
  return selections;
}

function normalizeTeamList(rawTeams: TeamConfig[]): TeamConfig[] {
  return rawTeams.map((t, idx) => {
    const palette = deriveTeamPaletteFromAccent(t.accentHex || '#00D2BE');
    return {
      ...palette,
      ...t,
      index: idx,
      code: (t.code || t.name.slice(0, 3) || 'F1').toUpperCase().slice(0, 3),
      countryCode: (t.countryCode || 'GBR').toUpperCase(),
      logoDataUrl: t.logoDataUrl ?? null,
      carSpeed: clampRating0To10(
        (t as Partial<TeamConfig>).carSpeed,
        getBuiltinTeamDefaultSpeed(t.id)
      ),
      drivers: Array.isArray(t.drivers)
        ? t.drivers.map((d) => {
            const safeName = toPureEnglishDriverName(d.name);
            return {
              id: d.id || `drv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: safeName,
              shortCode: deriveDriverShortCode(safeName, d.shortCode),
              number: String(d.number ?? '1'),
              countryCode: (d.countryCode || t.countryCode || 'GBR').toUpperCase(),
              driverSkill: clampRating0To10(
                (d as { driverSkill?: unknown }).driverSkill,
                getBuiltinDriverDefaultSkill(d.id)
              ),
            };
          })
        : [],
    };
  });
}

function hydrateLiveriesUrls(
  rawMap: Record<string, LiveryItem[]>,
  teams: TeamConfig[]
): Record<string, LiveryItem[]> {
  const hydrated: Record<string, LiveryItem[]> = {};
  for (const team of teams) {
    const list = rawMap[team.id];
    if (!Array.isArray(list)) {
      // If a default folder exists and wasn't explicitly saved yet, fall back to empty or scanned
      hydrated[team.id] = (TEAM_SCANNED_LIVERIES[team.id] ?? []).map((item) => ({
        ...item,
      }));
      continue;
    }
    const validDriverIds = new Set(team.drivers.map((d) => d.id));
    hydrated[team.id] = list.map((item) => {
      const resolvedUrl =
        item.builtinKey && SCANNED_LIVERY_URL_BY_KEY[item.builtinKey]
          ? SCANNED_LIVERY_URL_BY_KEY[item.builtinKey]
          : item.url;
      const rawFilename = item.builtinKey
        ? (item.builtinKey.split('/').pop() ?? '')
        : '';
      const defaultDriverId = item.builtinKey
        ? getBuiltinLiveryDefaultDriver(team.id, rawFilename)
        : null;
      const storedDriverId =
        item.driverId && validDriverIds.has(item.driverId) ? item.driverId : null;
      return {
        ...item,
        teamId: team.id,
        url: resolvedUrl,
        driverId:
          storedDriverId ??
          (defaultDriverId && validDriverIds.has(defaultDriverId)
            ? defaultDriverId
            : null),
      };
    });
  }
  return hydrated;
}

/**
 * Loads full team roster, driver lineups, per-team liveries, and active selections from IndexedDB.
 * IMPORTANT: If IndexedDB already contains > MAX_TEAMS (20) abnormal records, ALL user teams are
 * preserved without silent deletion and `overLimitDetected: true` is flagged to show a warning!
 */
export async function loadGarageFromIndexedDB(): Promise<LoadedGarageSnapshot> {
  const defaultTeams = cloneDefaultTeams();
  const defaultLiveries = cloneDefaultLiveriesByTeam();
  const defaultSelections = buildDefaultActiveSelections(defaultTeams, defaultLiveries);

  try {
    const db = await openGarageDb();
    const isInit = await idbGet<boolean>(db, KEY_INITIALIZED);

    if (!isInit) {
      // First-time migration: merge any legacy localStorage finish/selection if present
      try {
        const rawLs = window.localStorage.getItem(LEGACY_LS_KEY);
        if (rawLs) {
          const parsed = JSON.parse(rawLs) as Record<string, Partial<TeamLiveryState>>;
          for (const t of defaultTeams) {
            const saved = parsed[t.id];
            if (saved && (saved.finish === 'matte' || saved.finish === 'metallic' || saved.finish === 'gloss')) {
              defaultSelections[t.id] = {
                ...defaultSelections[t.id],
                finish: saved.finish,
              };
            }
          }
        }
      } catch {
        // Ignore legacy parse error
      }

      await idbPutMany(db, [
        [KEY_INITIALIZED, true],
        [KEY_TEAMS, defaultTeams],
        [KEY_LIVERIES_BY_TEAM, defaultLiveries],
        [KEY_ACTIVE_SELECTIONS, defaultSelections],
      ]);
      db.close();

      return {
        teams: defaultTeams,
        liveriesByTeam: defaultLiveries,
        activeSelections: defaultSelections,
        overLimitDetected: defaultTeams.length > MAX_TEAMS,
      };
    }

    const storedTeams = await idbGet<TeamConfig[]>(db, KEY_TEAMS);
    const storedLiveries = await idbGet<Record<string, LiveryItem[]>>(
      db,
      KEY_LIVERIES_BY_TEAM
    );
    const storedSelections = await idbGet<Record<string, TeamLiveryState>>(
      db,
      KEY_ACTIVE_SELECTIONS
    );
    db.close();

    // Never drop > MAX_TEAMS records on read; guarantee at least 1 team if corrupted empty
    const teams =
      Array.isArray(storedTeams) && storedTeams.length > 0
        ? normalizeTeamList(storedTeams)
        : defaultTeams;

    const liveriesByTeam = storedLiveries
      ? hydrateLiveriesUrls(storedLiveries, teams)
      : defaultLiveries;

    const fallbackSelections = buildDefaultActiveSelections(teams, liveriesByTeam);
    const activeSelections: Record<string, TeamLiveryState> = {};

    for (const t of teams) {
      const saved = storedSelections?.[t.id];
      const teamList = liveriesByTeam[t.id] ?? [];
      if (!saved) {
        activeSelections[t.id] = fallbackSelections[t.id];
        continue;
      }

      // Re-link by liveryId if present so renamed/driver-rebound or re-hashed built-in URLs stay in sync
      const matchedItem = saved.liveryId
        ? teamList.find((item) => item.id === saved.liveryId)
        : teamList.find((item) => item.url === saved.url);

      if (matchedItem) {
        activeSelections[t.id] = {
          liveryId: matchedItem.id,
          url: matchedItem.url,
          name: matchedItem.name,
          finish: saved.finish ?? 'gloss',
          driverId: matchedItem.driverId ?? null,
        };
      } else if (saved.url === null || saved.url === '/liveries/uv-template.png') {
        activeSelections[t.id] = {
          liveryId: null,
          url: saved.url,
          name: saved.name || '素车白底（空白基础贴图）',
          finish: saved.finish ?? 'gloss',
          driverId: null,
        };
      } else if (typeof saved.url === 'string' && saved.url.startsWith('data:')) {
        activeSelections[t.id] = {
          liveryId: saved.liveryId ?? null,
          url: saved.url,
          name: saved.name || '自定义涂装',
          finish: saved.finish ?? 'gloss',
          driverId: saved.driverId ?? null,
        };
      } else {
        activeSelections[t.id] = {
          ...fallbackSelections[t.id],
          finish: saved.finish ?? 'gloss',
        };
      }
    }

    return {
      teams,
      liveriesByTeam,
      activeSelections,
      overLimitDetected: teams.length > MAX_TEAMS,
    };
  } catch {
    return {
      teams: defaultTeams,
      liveriesByTeam: defaultLiveries,
      activeSelections: defaultSelections,
      overLimitDetected: false,
    };
  }
}

type GaragePersistPayload = {
  teams?: TeamConfig[];
  liveriesByTeam?: Record<string, LiveryItem[]>;
  activeSelections?: Record<string, TeamLiveryState>;
};

let persistInFlight = false;
let pendingPersistPayload: GaragePersistPayload | null = null;

async function flushPersistPayload(payload: GaragePersistPayload): Promise<void> {
  try {
    const db = await openGarageDb();
    const entries: [string, unknown][] = [[KEY_INITIALIZED, true]];
    if (payload.teams !== undefined) {
      entries.push([KEY_TEAMS, payload.teams]);
    }
    if (payload.liveriesByTeam !== undefined) {
      entries.push([KEY_LIVERIES_BY_TEAM, payload.liveriesByTeam]);
    }
    if (payload.activeSelections !== undefined) {
      entries.push([KEY_ACTIVE_SELECTIONS, payload.activeSelections]);
    }
    await idbPutMany(db, entries);
    db.close();
  } catch {
    // Gracefully keep in-memory state if private browsing blocks IndexedDB writes
  }
}

export async function persistGarageToIndexedDB(
  payload: GaragePersistPayload
): Promise<void> {
  if (persistInFlight) {
    pendingPersistPayload = {
      ...pendingPersistPayload,
      ...payload,
    };
    return;
  }

  persistInFlight = true;
  try {
    await flushPersistPayload(payload);
    while (pendingPersistPayload) {
      const next = pendingPersistPayload;
      pendingPersistPayload = null;
      await flushPersistPayload(next);
    }
  } finally {
    persistInFlight = false;
  }
}

export async function resetGarageInIndexedDB(): Promise<LoadedGarageSnapshot> {
  const teams = cloneDefaultTeams();
  const liveriesByTeam = cloneDefaultLiveriesByTeam();
  const activeSelections = buildDefaultActiveSelections(teams, liveriesByTeam);

  await persistGarageToIndexedDB({
    teams,
    liveriesByTeam,
    activeSelections,
  });

  try {
    window.localStorage.removeItem(LEGACY_LS_KEY);
  } catch {
    // Ignore
  }

  return {
    teams,
    liveriesByTeam,
    activeSelections,
    overLimitDetected: false,
  };
}
