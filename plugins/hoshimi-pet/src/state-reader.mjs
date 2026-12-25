import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MIN_SIZE = 64;
export const MAX_SIZE = 220;
export const MIN_IDLE_INTERVAL = 15;
export const MAX_IDLE_INTERVAL = 180;
const DEFAULT_SETTINGS = Object.freeze({
  enabled: true, skin: 'gemini', position: 'right', size: 140, roam: true, idleInterval: 45,
});
const SKINS = new Set(['gemini', 'gemini-magician']);
const POSE = /^[a-z0-9_-]+$/i;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const REACTIONS = new Set(['happy', 'proud', 'oops', 'surprised']);
const HOOK_POSES = new Set([
  'idle', 'thinking', 'reading', 'writing', 'running', 'searching',
  'drawing', 'delegating', 'asking', 'listening', 'compact', 'sleeping', 'tired', ...REACTIONS,
]);
const STUCK_AFTER = 180_000;
const CLI_RECENT = 600_000;
const REACTION_WINDOW = 12_000;
const SESSION_DONE_SHOW = 4_000;
const HOOK_FILES = ['gemini@antigravity-state.json', 'gemini-state.json', 'gemini-sessions.json'];
const MULTI_ASSET_FALLBACKS = {
  busy_left: ['thinking'],
  busy_right: ['thinking'],
  swamped_left: ['busy_left', 'thinking'],
  swamped_right: ['busy_right', 'thinking'],
};
const COMPACTIONS = `
  SELECT COUNT(CASE WHEN step_type = 23 AND status = 3 THEN 1 END) AS compactionCount,
         MAX(CASE WHEN step_type = 23 AND status = 3 THEN idx END) AS lastCompaction,
         MAX(CASE WHEN step_type = 15 THEN idx END) AS lastResponse
  FROM steps`;
const EMPTY_STATE = Object.freeze({ pose: 'idle', event: null, tool: null, ts: null });
const EMPTY_COMPACTION = Object.freeze({ compactionCount: 0, justCompacted: false });

export class InvalidInput extends Error {}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readJson(filename) {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

function validateSettings(value, allowed = Object.keys(DEFAULT_SETTINGS)) {
  if (!isRecord(value) || Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new InvalidInput('Invalid settings fields');
  }
  for (const field of ['enabled', 'roam']) {
    if (Object.hasOwn(value, field) && typeof value[field] !== 'boolean') {
      throw new InvalidInput(`${field} must be a boolean`);
    }
  }
  if (Object.hasOwn(value, 'skin') && !SKINS.has(value.skin)) {
    throw new InvalidInput('skin must be gemini or gemini-magician');
  }
  if (Object.hasOwn(value, 'position') && value.position !== 'right') {
    throw new InvalidInput('position must be right');
  }
  if (Object.hasOwn(value, 'size') && (!Number.isInteger(value.size) || value.size < MIN_SIZE || value.size > MAX_SIZE)) {
    throw new InvalidInput(`size must be an integer from ${MIN_SIZE} to ${MAX_SIZE}`);
  }
  if (Object.hasOwn(value, 'idleInterval') && (!Number.isInteger(value.idleInterval)
      || value.idleInterval < MIN_IDLE_INTERVAL || value.idleInterval > MAX_IDLE_INTERVAL)) {
    throw new InvalidInput(`idleInterval must be an integer from ${MIN_IDLE_INTERVAL} to ${MAX_IDLE_INTERVAL}`);
  }
}

function normalizeSettings(stored) {
  if (stored === undefined) return { ...DEFAULT_SETTINGS };
  try {
    validateSettings(stored);
  } catch (error) {
    if (!(error instanceof InvalidInput)) throw error;
    throw new Error(`Invalid persisted settings: ${error.message}`, { cause: error });
  }
  return { ...DEFAULT_SETTINGS, ...stored };
}

function timestamp(value) {
  if (typeof value === 'string' && value.trim() !== '') {
    value = /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : Date.parse(value);
  }
  if (!Number.isFinite(value) || value <= 0) return null;
  return value < 1e11 ? value * 1000 : value;
}

function normalizeState(record) {
  if (!isRecord(record)) return null;
  const state = isRecord(record.state) ? { ...record, ...record.state } : record;
  const rawPose = state.pose ?? state.animation ?? state.status ?? state.state;
  const pose = typeof rawPose === 'string' ? rawPose.toLowerCase() : null;
  if (!HOOK_POSES.has(pose)) return null;
  const ts = timestamp(state.ts ?? state.timestamp ?? state.updatedAt ?? state.updated_at ?? state.lastUpdated);
  const event = state.event ?? state.eventType;
  const tool = state.tool ?? state.toolName;
  return {
    pose,
    event: typeof event === 'string' ? event : null,
    tool: typeof tool === 'string' ? tool : null,
    ts,
  };
}

function stuckAfter({ pose, event }) {
  return pose === 'thinking' && (event === 'PreInvocation' || event === 'BeforeModel') ? CLI_RECENT : STUCK_AFTER;
}

function expireState(state, now) {
  const { pose, ts } = state;
  if (pose === 'idle') return state;
  const maxAge = pose === 'asking' ? CLI_RECENT : REACTIONS.has(pose) ? REACTION_WINDOW : stuckAfter(state);
  return ts === null || ts > now + 5000 || now - ts > maxAge ? { ...EMPTY_STATE, ts } : state;
}

function sessionKind(state, now) {
  const { pose, event, ts } = state;
  if (ts === null || ts > now + 5000) return null;
  const age = now - ts;
  if (pose === 'asking') return age < CLI_RECENT ? 'ask' : null;
  if (pose === 'happy' || pose === 'proud') return age < SESSION_DONE_SHOW ? 'done' : null;
  if ((pose === 'oops' || pose === 'surprised') && event === 'Stop') return age < SESSION_DONE_SHOW ? 'error' : null;
  if (pose === 'idle' || pose === 'sleeping' || pose === 'tired' || pose === 'surprised') return null;
  return age < stuckAfter(state) ? 'work' : null;
}

function summarizeSessions(records, time) {
  const sessions = [];
  let busyCount = 0;
  let asking = false;
  for (const { id, state } of records.values()) {
    const kind = sessionKind(state, time);
    if (!kind) continue;
    if (kind === 'ask') asking = true;
    if (kind === 'work' || kind === 'ask') busyCount++;
    sessions.push({ id, pose: state.pose, kind, ts: state.ts });
  }
  sessions.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const active = busyCount >= 2;
  return {
    active, busyCount, level: !active ? 'none' : asking ? 'asking' : busyCount >= 3 ? 'swamped' : 'busy',
    asking, sessions: sessions.slice(0, 8),
  };
}

function queryCompactions(location) {
  const db = new DatabaseSync(location, { readOnly: true, timeout: 80 });
  try {
    return db.prepare(COMPACTIONS).get();
  } finally {
    db.close();
  }
}

const BUNDLED_ASSETS_DIR = fileURLToPath(new URL('../assets/characters', import.meta.url));
const BUNDLED_EFFECTS_FILE = fileURLToPath(new URL('../assets/effects.js', import.meta.url));

export function crossPetAssetsDir() {
  if (process.env.HOSHIMI_PET_ASSETS_DIR) return process.env.HOSHIMI_PET_ASSETS_DIR;
  if (fs.existsSync(BUNDLED_ASSETS_DIR)) return BUNDLED_ASSETS_DIR;
  return process.platform === 'win32'
    ? 'C:\\AI\\CrossPet\\characters' : path.join(os.homedir(), 'CrossPet', 'characters');
}

export function crossPetEffectsFile(assetsDir) {
  if (process.env.HOSHIMI_PET_EFFECTS_FILE) return process.env.HOSHIMI_PET_EFFECTS_FILE;
  if (assetsDir) {
    if (assetsDir === BUNDLED_ASSETS_DIR && fs.existsSync(BUNDLED_EFFECTS_FILE)) return BUNDLED_EFFECTS_FILE;
    return path.join(assetsDir, '..', 'web', 'effects.js');
  }
  if (fs.existsSync(BUNDLED_EFFECTS_FILE)) return BUNDLED_EFFECTS_FILE;
  return path.join(crossPetAssetsDir(), '..', 'web', 'effects.js');
}

export function createStateReader({
  settingsFile = fileURLToPath(new URL('../data/settings.json', import.meta.url)),
  assetsDir = crossPetAssetsDir(),
  stateDir = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'CrossPet', 'state'),
  conversationsDir = path.join(os.homedir(), '.gemini', 'antigravity', 'conversations'),
  now = Date.now,
  onError = () => {},
} = {}) {
  const assetCache = new Map();
  const observedCompactions = new Map();
  const stateErrors = new Map();

  function getSettings() {
    return normalizeSettings(readJson(settingsFile));
  }

  function updateSettings(patch, allowed) {
    validateSettings(patch, allowed);
    const settings = { ...getSettings(), ...patch };
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    const temporary = `${settingsFile}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, settingsFile);
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    return settings;
  }

  function assetFile(skin, pose) {
    const key = `${skin}/${pose}`;
    const cached = assetCache.get(key);
    if (cached) return cached;
    try {
      const directory = path.join(fs.realpathSync(assetsDir), skin);
      const filename = fs.realpathSync(path.join(directory, `${pose}.webp`));
      const relative = path.relative(directory, filename);
      if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`) ||
          path.extname(filename).toLowerCase() !== '.webp') {
        throw new InvalidInput('Asset resolves outside its skin directory');
      }
      const asset = { buffer: fs.readFileSync(filename), resolvedSkin: skin, resolvedPose: pose };
      assetCache.set(key, asset);
      return asset;
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw error;
    }
  }

  function getAsset(skin, pose) {
    if (!SKINS.has(skin) || typeof pose !== 'string' || !POSE.test(pose)) {
      throw new InvalidInput('Invalid asset skin or pose');
    }
    pose = pose.toLowerCase();
    const poses = [pose, ...(Object.hasOwn(MULTI_ASSET_FALLBACKS, pose) ? MULTI_ASSET_FALLBACKS[pose] : [])];
    for (const candidate of poses) {
      const requested = assetFile(skin, candidate);
      if (requested) return requested;
    }
    if (skin === 'gemini') {
      return (pose !== 'idle' ? assetFile(skin, 'idle-3') ?? assetFile(skin, 'idle-2') : null)
        ?? assetFile(skin, 'idle');
    }
    if (pose !== 'idle' && pose !== 'idle-blink') {
      for (const candidate of poses) {
        const fallback = assetFile('gemini', candidate);
        if (fallback) return fallback;
      }
    }
    return assetFile(skin, 'idle') ?? assetFile('gemini', 'idle');
  }

  function reportStateError(key, error) {
    if (stateErrors.get(key) !== error.message) {
      stateErrors.set(key, error.message);
      onError(error);
    }
  }

  function readHookFile(filename) {
    try {
      const value = readJson(path.join(stateDir, filename));
      stateErrors.delete(filename);
      return value;
    } catch (error) {
      reportStateError(filename, error);
    }
  }

  function otherSessionFiles() {
    try {
      const files = fs.readdirSync(stateDir, { withFileTypes: true });
      stateErrors.delete(stateDir);
      return files.filter((file) => file.isFile() && !file.name.startsWith('.')
        && file.name.endsWith('-sessions.json') && !HOOK_FILES.includes(file.name))
        .map(({ name }) => name).sort();
    } catch (error) {
      if (error.code !== 'ENOENT') reportStateError(stateDir, error);
      return [];
    }
  }

  function readHookState(cascadeId) {
    const time = now();
    let newest = null;
    let matched = null;
    const records = new Map();
    for (const filename of [...HOOK_FILES, ...otherSessionFiles()]) {
      const value = readHookFile(filename);
      const sessions = value?.sessions ?? value;
      const sessionFile = filename.endsWith('-sessions.json');
      const legacyFile = HOOK_FILES.includes(filename);
      const entries = sessionFile
        ? (isRecord(sessions) || Array.isArray(sessions) ? Object.entries(sessions) : [])
        : [[null, value]];
      for (const [key, entry] of entries) {
        const state = normalizeState(entry);
        if (!state) continue;
        const explicitId = entry.session ?? entry.cascadeId ?? entry.cascade_id ?? entry.state?.session ?? entry.state?.cascadeId;
        const sessionId = explicitId ?? entry.state?.cascade_id ?? (Array.isArray(sessions) ? null : key);
        if (typeof sessionId === 'string' && sessionId.trim() && state.ts !== null) {
          const normalizedId = sessionId.trim().toLowerCase();
          if (!records.has(normalizedId) || state.ts > records.get(normalizedId).state.ts) {
            records.set(normalizedId, { id: sessionId.trim(), state });
          }
        }
        if (!legacyFile) continue;
        const id = explicitId ?? key;
        const ts = state.ts ?? 0;
        if (!newest || ts > (newest.ts ?? 0)) newest = state;
        if (cascadeId && typeof id === 'string' && id.toLowerCase() === cascadeId
            && (!matched || ts > (matched.ts ?? 0))) matched = state;
      }
    }
    return { ...expireState(matched ?? newest ?? EMPTY_STATE, time), multi: summarizeSessions(records, time) };
  }

  function readCompaction(cascadeId) {
    if (!cascadeId) return EMPTY_COMPACTION;
    const filename = path.resolve(conversationsDir, `${cascadeId}.db`);
    if (!fs.existsSync(filename)) return EMPTY_COMPACTION;
    let row;
    try {
      row = queryCompactions(filename);
    } catch {
      try {
        const url = pathToFileURL(filename);
        url.searchParams.set('immutable', '1');
        row = queryCompactions(url);
      } catch {
        return EMPTY_COMPACTION;
      }
    }
    const { compactionCount, lastCompaction, lastResponse } = row;
    const previous = observedCompactions.get(cascadeId);
    observedCompactions.delete(cascadeId);
    if (observedCompactions.size >= 128) {
      observedCompactions.delete(observedCompactions.keys().next().value);
    }
    observedCompactions.set(cascadeId, compactionCount);
    return {
      compactionCount,
      justCompacted: (previous !== undefined && compactionCount > previous)
        || (lastCompaction !== null && (lastResponse === null || lastCompaction > lastResponse)),
    };
  }

  function getState(cascadeId) {
    const id = typeof cascadeId === 'string' && cascadeId ? cascadeId.toLowerCase() : null;
    return { settings: getSettings(), ...readHookState(id), ...readCompaction(id && UUID.test(id) ? id : null) };
  }

  return { getSettings, updateSettings, getAsset, getState };
}
