export const SERVER_URL_STORAGE_KEY = 'pos_server_url_v1';
export const SERVER_TOKENS_STORAGE_KEY = 'pos_server_tokens_v1';
export const SAVED_SERVERS_STORAGE_KEY = 'pos_saved_servers_v1';
const CLIENT_ID_STORAGE_KEY = 'pos_client_id_v1';
const MAX_SAVED_SERVERS = 8;

export interface SavedServer {
  url: string;
  lastConnectedAt: string;
}

let cachedClientId = '';

function readStorage(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeStorage(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

function readTokenMap(): Record<string, string> {
  const raw = readStorage(typeof localStorage !== 'undefined' ? localStorage : undefined, SERVER_TOKENS_STORAGE_KEY);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const normKey = normalizeServerUrl(k);
      if (normKey && typeof v === 'string' && v) {
        out[normKey] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeTokenMap(map: Record<string, string>): void {
  writeStorage(
    typeof localStorage !== 'undefined' ? localStorage : undefined,
    SERVER_TOKENS_STORAGE_KEY,
    JSON.stringify(map)
  );
}

function writeSavedServers(servers: SavedServer[]): void {
  writeStorage(
    typeof localStorage !== 'undefined' ? localStorage : undefined,
    SAVED_SERVERS_STORAGE_KEY,
    JSON.stringify(servers)
  );
}

export function isElectronFileMode(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'file:';
}

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (
    window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }
  ).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export function isStandaloneClientApp(): boolean {
  return isElectronFileMode() || isCapacitorNative();
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  return withScheme.replace(/\/+$/, '');
}

export function getDefaultServerUrl(): string {
  if (isStandaloneClientApp()) {
    return '';
  }
  if (
    typeof window !== 'undefined' &&
    (window.location.protocol === 'http:' || window.location.protocol === 'https:')
  ) {
    return normalizeServerUrl(window.location.origin);
  }
  return '';
}

export function getActiveServerUrl(): string {
  const stored = readStorage(typeof localStorage !== 'undefined' ? localStorage : undefined, SERVER_URL_STORAGE_KEY);
  const normalized = stored ? normalizeServerUrl(stored) : '';
  return normalized || getDefaultServerUrl();
}

export function getTokenForServer(url: string): string {
  const norm = normalizeServerUrl(url);
  if (!norm) return '';
  const map = readTokenMap();
  return map[norm] ?? '';
}

export function getSavedServers(): SavedServer[] {
  const raw = readStorage(typeof localStorage !== 'undefined' ? localStorage : undefined, SAVED_SERVERS_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const list: SavedServer[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as { url?: unknown; lastConnectedAt?: unknown };
      if (typeof rec.url !== 'string') continue;
      const normUrl = normalizeServerUrl(rec.url);
      if (!normUrl || seen.has(normUrl)) continue;
      seen.add(normUrl);
      list.push({
        url: normUrl,
        lastConnectedAt:
          typeof rec.lastConnectedAt === 'string' && rec.lastConnectedAt
            ? rec.lastConnectedAt
            : new Date(0).toISOString(),
      });
    }
    list.sort((a, b) => b.lastConnectedAt.localeCompare(a.lastConnectedAt));
    return list.slice(0, MAX_SAVED_SERVERS);
  } catch {
    return [];
  }
}

export function saveConnection(url: string, token: string): void {
  const normUrl = normalizeServerUrl(url);
  if (!normUrl) return;

  const storage = typeof localStorage !== 'undefined' ? localStorage : undefined;
  writeStorage(storage, SERVER_URL_STORAGE_KEY, normUrl);

  const tokens = readTokenMap();
  tokens[normUrl] = token;
  writeTokenMap(tokens);

  const existing = getSavedServers().filter((entry) => entry.url !== normUrl);
  const updated: SavedServer[] = [
    { url: normUrl, lastConnectedAt: new Date().toISOString() },
    ...existing,
  ].slice(0, MAX_SAVED_SERVERS);
  writeSavedServers(updated);
}

export function clearActiveToken(): void {
  const activeUrl = getActiveServerUrl();
  if (!activeUrl) return;
  const tokens = readTokenMap();
  if (activeUrl in tokens) {
    delete tokens[activeUrl];
    writeTokenMap(tokens);
  }
}

export function removeSavedServer(url: string): SavedServer[] {
  const normUrl = normalizeServerUrl(url);
  const updated = getSavedServers().filter((entry) => entry.url !== normUrl);
  writeSavedServers(updated);

  if (normUrl) {
    const tokens = readTokenMap();
    if (normUrl in tokens) {
      delete tokens[normUrl];
      writeTokenMap(tokens);
    }
  }

  return updated;
}

export function getClientId(): string {
  if (cachedClientId) return cachedClientId;
  const storage = typeof sessionStorage !== 'undefined' ? sessionStorage : undefined;
  const existing = readStorage(storage, CLIENT_ID_STORAGE_KEY);
  if (existing) {
    cachedClientId = existing;
    return existing;
  }
  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `pos_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  cachedClientId = generated;
  writeStorage(storage, CLIENT_ID_STORAGE_KEY, generated);
  return generated;
}
