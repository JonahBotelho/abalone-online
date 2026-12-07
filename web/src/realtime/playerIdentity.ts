const DISPLAY_NAME_KEY = 'abalone-display-name';
const DEFAULT_DISPLAY_NAME = 'Player';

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
