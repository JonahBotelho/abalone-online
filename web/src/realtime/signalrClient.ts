/// <reference types="vite/client" />

import { HubConnectionBuilder, HubConnectionState, LogLevel, type HubConnection } from '@microsoft/signalr';
import type { ConnectionState, OnlineRoomSnapshot } from '../types/game';

export class HubCallError extends Error {
  constructor(public readonly code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'HubCallError';
  }
}

export function parseHubError(error: unknown): HubCallError {
  if (error instanceof HubCallError) return error;

  const message = (error instanceof Error ? error.message : String(error))
    .replace(/^(?:An unexpected error occurred invoking '[^']+' on the server\.\s*|Failed to invoke '[^']+' due to an error on the server\.\s*)?HubException:\s*/, '');
  const match = /^([a-z][a-z0-9_]*):\s*([\s\S]*)$/.exec(message);
  return match
    ? new HubCallError(match[1], match[2], { cause: error })
    : new HubCallError('hub_error', message, { cause: error });
}

export interface OnlineTransport {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  getConnectionState(): ConnectionState;
  onConnectionStateChange(listener: (state: ConnectionState) => void): () => void;
  onRoomUpdated(listener: (snapshot: OnlineRoomSnapshot) => void): () => void;
  onReconnected(listener: () => void): () => void;
  onQueueChanged?(listener: () => void): () => void;
  invoke<T>(method: string, ...args: unknown[]): Promise<T>;
}

export function resolveApiBaseUrl(baseUrl?: string): string {
  return (baseUrl ?? import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
}

export class SignalRTransport implements OnlineTransport {
  private readonly connection: HubConnection;
  private state: ConnectionState = 'disconnected';
  private startPromise: Promise<void> | null = null;
  private readonly stateListeners = new Set<(state: ConnectionState) => void>();
  private readonly roomListeners = new Set<(snapshot: OnlineRoomSnapshot) => void>();
  private readonly reconnectListeners = new Set<() => void>();
  private readonly queueListeners = new Set<() => void>();

  constructor(accessTokenFactory: () => Promise<string>, baseUrl?: string) {
    this.connection = new HubConnectionBuilder()
      .withUrl(`${resolveApiBaseUrl(baseUrl)}/hubs/game`, { accessTokenFactory })
      .configureLogging(LogLevel.Warning)
      .withAutomaticReconnect({ nextRetryDelayInMilliseconds: ({ previousRetryCount, elapsedMilliseconds }) =>
        elapsedMilliseconds >= 120_000 ? null : [0, 1000, 2000, 5000][previousRetryCount] ?? 5000 })
      .build();

    this.connection.onreconnecting(() => this.setConnectionState('reconnecting'));
    this.connection.onreconnected(() => {
      this.setConnectionState('connected');
      for (const listener of this.reconnectListeners) listener();
    });
    this.connection.onclose(() => this.setConnectionState('disconnected'));
    this.connection.on('RoomUpdated', (snapshot: OnlineRoomSnapshot) => {
      for (const listener of this.roomListeners) listener(snapshot);
    });
    this.connection.on('QueueChanged', () => {
      for (const listener of this.queueListeners) listener();
    });
  }

  connect(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    if (this.state === 'connected') return Promise.resolve();
    if (this.state === 'reconnecting') {
      return new Promise((resolve, reject) => {
        const unsubscribe = this.onConnectionStateChange((state) => {
          if (state === 'connected' || state === 'disconnected') {
            unsubscribe();
            if (state === 'connected') resolve();
            else reject(new HubCallError('disconnected', 'The connection could not be restored.'));
          }
        });
      });
    }

    const startPromise = this.connection.start()
      .catch((error: unknown) => { throw parseHubError(error); })
      .finally(() => {
        this.startPromise = null;
        this.setConnectionState(this.connection.state === HubConnectionState.Connected ? 'connected' : 'disconnected');
      });
    this.startPromise = startPromise;
    this.setConnectionState('connecting');
    return startPromise;
  }

  async disconnect(): Promise<void> {
    await this.connection.stop();
    this.setConnectionState('disconnected');
  }

  getConnectionState(): ConnectionState {
    return this.state;
  }

  onConnectionStateChange(listener: (state: ConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  onRoomUpdated(listener: (snapshot: OnlineRoomSnapshot) => void): () => void {
    this.roomListeners.add(listener);
    return () => this.roomListeners.delete(listener);
  }

  onReconnected(listener: () => void): () => void {
    this.reconnectListeners.add(listener);
    return () => this.reconnectListeners.delete(listener);
  }

  onQueueChanged(listener: () => void): () => void {
    this.queueListeners.add(listener);
    return () => this.queueListeners.delete(listener);
  }

  async invoke<T>(method: string, ...args: unknown[]): Promise<T> {
    try {
      return await this.connection.invoke<T>(method, ...args);
    } catch (error) {
      throw parseHubError(error);
    }
  }

  private setConnectionState(state: ConnectionState): void {
    if (this.state === state) return;
    this.state = state;
    for (const listener of this.stateListeners) listener(state);
  }
}

export async function wakeUpBackend(baseUrl?: string): Promise<boolean> {
  const healthUrl = `${resolveApiBaseUrl(baseUrl)}/health`;
  // Give a cold Render instance up to two attempts to start responding.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 1000));

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35_000);
    try {
      const response = await fetch(healthUrl, { cache: 'no-store', signal: controller.signal });
      if (response.ok) return true;
      if (response.status < 500 && response.status !== 429) return false;
    } catch {
      // A timed-out or failed request can be retried as the backend starts.
    } finally {
      clearTimeout(timeout);
    }
  }
  return false;
}
