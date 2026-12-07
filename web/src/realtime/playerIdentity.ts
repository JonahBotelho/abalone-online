const PLAYER_ID_KEY = 'abalone-player-id';
const DISPLAY_NAME_KEY = 'abalone-display-name';
const DEFAULT_DISPLAY_NAME = 'Player';
const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

let inMemoryPlayerId: string | undefined;

function createPlayerId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  // randomUUID is restricted to secure contexts, including localhost.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function getOrCreatePlayerId(storage?: Storage): string {
  try {
    // Accessing localStorage itself can throw when storage is blocked.
    const availableStorage = storage ?? globalThis.localStorage;
    const saved = availableStorage?.getItem(PLAYER_ID_KEY);
    if (saved && UUID_PATTERN.test(saved) && saved !== '00000000-0000-0000-0000-000000000000') {
      inMemoryPlayerId = saved.toLowerCase();
      return inMemoryPlayerId;
    }

    inMemoryPlayerId ??= createPlayerId();
    availableStorage?.setItem(PLAYER_ID_KEY, inMemoryPlayerId);
  } catch {
    inMemoryPlayerId ??= createPlayerId();
  }
  return inMemoryPlayerId;
}

export function getSavedDisplayName(storage?: Storage): string {
  try {
    return (storage ?? globalThis.localStorage)?.getItem(DISPLAY_NAME_KEY) || DEFAULT_DISPLAY_NAME;
  } catch {
    return DEFAULT_DISPLAY_NAME;
  }
}

export function saveDisplayName(name: string, storage?: Storage): string {
  const displayName = name.trim().slice(0, 24) || DEFAULT_DISPLAY_NAME;
  try {
    (storage ?? globalThis.localStorage)?.setItem(DISPLAY_NAME_KEY, displayName);
  } catch {
    // The caller can still use the display name for the current session.
  }
  return displayName;
}

export function normalizeRoomCode(input: string): string {
  return input.replace(/[\s-]/g, '').toUpperCase();
}

export function extractRoomCodeFromPath(pathname: string): string | null {
  const match = /^\/room\/([a-z0-9]{4,12})\/?$/i.exec(pathname);
  return match ? normalizeRoomCode(match[1]) : null;
}
