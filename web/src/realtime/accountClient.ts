import { resolveApiBaseUrl } from './signalrClient';

export interface PlayerProfile {
  playerId: string;
  isGuest: boolean;
  email: string | null;
}

interface BrowserSession {
  player: PlayerProfile;
  accessToken: string;
}

const SESSION_KEY = 'abalone-browser-session';

function sessionHint(): string | null {
  try {
    return window.localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function announceSession(active: boolean) {
  try {
    if (active) window.localStorage.setItem(SESSION_KEY, String(Date.now()));
    else window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // The browser cookie still stores the session when local storage is restricted.
  }
}

async function withBrowserLock<T>(work: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  return locks ? await locks.request(SESSION_KEY, work) : work();
}

export class AccountClient {
  private session: BrowserSession | null = null;
  private freshUntil = 0;
  private opening: Promise<BrowserSession> | null = null;
  private readonly listeners = new Set<(profile: PlayerProfile | null) => void>();

  subscribe(listener: (profile: PlayerProfile | null) => void): () => void {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SESSION_KEY) return;
      if (event.newValue === null) this.setSession(null);
      else void this.openSession(true).catch(() => {});
    };
    window.addEventListener('storage', onStorage);
    this.listeners.add(listener);
    listener(this.session?.player ?? null);
    return () => {
      window.removeEventListener('storage', onStorage);
      this.listeners.delete(listener);
    };
  }

  async resumeKnownSession(): Promise<void> {
    if (sessionHint()) await this.openSession();
  }

  async hubToken(): Promise<string> {
    // The backend may have restarted since this tab last used its access token.
    return (await this.openSession(true)).accessToken;
  }

  async authenticate(mode: 'register' | 'login', email: string, password: string): Promise<PlayerProfile> {
    const current = mode === 'register' ? await this.openSession(true) : null;
    const session = await withBrowserLock(async () => {
      const result = await this.send<BrowserSession>(`/api/auth/${mode}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(current ? { Authorization: `Bearer ${current.accessToken}` } : {}),
        },
        body: JSON.stringify({ email, password }),
      });
      this.setSession(result);
      announceSession(true);
      return result;
    });
    return session.player;
  }

  async logout(): Promise<void> {
    const { accessToken } = await this.openSession(true);
    await withBrowserLock(async () => {
      await this.send('/api/auth/logout', {
        method: 'POST', headers: { Authorization: `Bearer ${accessToken}` },
      });
      this.setSession(null);
      announceSession(false);
    });
  }

  async get<T>(path: string, signal: AbortSignal): Promise<T> {
    return this.sendAuthenticated(path, { signal });
  }

  put<T>(path: string, value: unknown): Promise<T> {
    return this.sendAuthenticated(path, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
    });
  }

  private async sendAuthenticated<T>(path: string, request: RequestInit): Promise<T> {
    for (const refresh of [false, true]) {
      const { accessToken } = await this.openSession(refresh);
      try {
        return await this.send<T>(path, {
          ...request, headers: { ...request.headers, Authorization: `Bearer ${accessToken}` },
        });
      } catch (error) {
        if (refresh || !(error instanceof RequestError) || error.status !== 401) throw error;
      }
    }
    throw new Error('Sign in to continue.');
  }

  private openSession(refresh = false): Promise<BrowserSession> {
    if (this.opening) return this.opening;
    if (!refresh && this.session && Date.now() < this.freshUntil) return Promise.resolve(this.session);

    const opening = withBrowserLock(async () => {
      const session = await this.send<BrowserSession>('/api/auth/session', { method: 'POST' });
      this.setSession(session);
      if (!sessionHint()) announceSession(true);
      return session;
    }).finally(() => { this.opening = null; });
    this.opening = opening;
    return opening;
  }

  private setSession(session: BrowserSession | null) {
    const previous = this.session?.player;
    this.session = session;
    this.freshUntil = Date.now() + 60_000;
    const player = session?.player;
    if (player?.playerId !== previous?.playerId || player?.isGuest !== previous?.isGuest ||
      player?.email !== previous?.email) {
      for (const listener of this.listeners) listener(player ?? null);
    }
  }

  private async send<T>(path: string, init: RequestInit): Promise<T> {
    const response = await fetch(`${resolveApiBaseUrl()}${path}`, { ...init, credentials: 'include' });
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { message?: string; detail?: string } | null;
      const fallback = response.status === 429 ? 'Too many requests. Try again in a minute.'
        : response.status === 403 ? 'This page requires a registered account.'
          : response.status === 404 ? 'This match could not be found.' : 'The server could not complete the request.';
      throw new RequestError(response.status, body?.message ?? body?.detail ?? fallback);
    }
    return response.status === 204 ? undefined as T : response.json();
  }
}

class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
