import { normalizeRoomCode } from '../realtime/playerIdentity';
import { resolveApiBaseUrl, type OnlineTransport } from '../realtime/signalrClient';
import type {
  ConnectionState,
  CreateRoomRequest,
  GameSnapshotDto,
  OnlineRoomSnapshot,
  PlayerColor,
  RoomSummaryDto,
} from '../types/game';
import type { QueueMode, QueueStatus } from '../types/matchmaking';

export class OnlineSession {
  private readonly unsubscribeTransport: readonly (() => void)[];
  private readonly snapshotListeners = new Set<(snapshot: OnlineRoomSnapshot) => void>();
  private readonly stateListeners = new Set<(state: ConnectionState) => void>();
  private activeRoomCode: string | null = null;
  private latestSnapshot: OnlineRoomSnapshot | null = null;
  private roomRevision = 0;
  private disposed = false;

  constructor(private readonly transport: OnlineTransport, private readonly baseUrl?: string) {
    this.unsubscribeTransport = [
      this.transport.onConnectionStateChange((state) => {
        for (const listener of this.stateListeners) listener(state);
      }),
      this.transport.onRoomUpdated((snapshot) => {
        if (snapshot.roomCode === this.activeRoomCode) this.publishSnapshot(snapshot);
      }),
      this.transport.onReconnected(() => {
        if (this.activeRoomCode) {
          // Keep the last snapshot if re-sync fails. A later reconnect or explicit sync can retry.
          void this.syncRoom(this.activeRoomCode).catch(() => {});
        }
      }),
    ];
  }

  getConnectionState(): ConnectionState {
    return this.transport.getConnectionState();
  }

  subscribe(listener: (snapshot: OnlineRoomSnapshot) => void): () => void {
    this.snapshotListeners.add(listener);
    if (this.latestSnapshot) listener(this.latestSnapshot);
    return () => this.snapshotListeners.delete(listener);
  }

  onConnectionStateChange(listener: (state: ConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  onQueueChanged(listener: () => void): () => void {
    return this.transport.onQueueChanged?.(listener) ?? (() => {});
  }

  joinQueue(mode: QueueMode, displayName: string): Promise<QueueStatus> {
    return this.invokeQueue('JoinQueue', mode, displayName);
  }

  getQueueStatus(): Promise<QueueStatus> {
    return this.invokeQueue('QueueStatus');
  }

  cancelQueue(): Promise<QueueStatus> {
    return this.invokeQueue('CancelQueue');
  }

  private async invokeQueue(method: string, ...args: unknown[]): Promise<QueueStatus> {
    if (this.disposed) throw new Error('The online session has been disposed.');
    await this.transport.connect();
    return this.transport.invoke<QueueStatus>(method, ...args);
  }

  async getRoomSummary(roomCode: string): Promise<RoomSummaryDto | null> {
    const code = encodeURIComponent(normalizeRoomCode(roomCode));
    const response = await fetch(`${resolveApiBaseUrl(this.baseUrl)}/api/rooms/${code}`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Room lookup failed (HTTP ${response.status}).`);
    return response.json();
  }

  createRoom(request: CreateRoomRequest): Promise<OnlineRoomSnapshot> {
    return this.invokeSnapshot('CreateRoom', [request], true);
  }

  joinRoom(roomCode: string, displayName: string): Promise<OnlineRoomSnapshot> {
    return this.invokeSnapshot('JoinRoom', [normalizeRoomCode(roomCode), displayName], true);
  }

  syncRoom(roomCode: string): Promise<OnlineRoomSnapshot> {
    return this.invokeSnapshot('SyncRoom', [normalizeRoomCode(roomCode)], true);
  }

  submitMove(roomCode: string, notation: string, expectedTurnNumber: number): Promise<OnlineRoomSnapshot> {
    return this.invokeRoomAction('SubmitMove', roomCode, notation, expectedTurnNumber);
  }

  offerDraw(roomCode: string): Promise<OnlineRoomSnapshot> {
    return this.invokeRoomAction('OfferDraw', roomCode);
  }

  respondDraw(roomCode: string, accept: boolean): Promise<OnlineRoomSnapshot> {
    return this.invokeRoomAction('RespondDraw', roomCode, accept);
  }

  resign(roomCode: string): Promise<OnlineRoomSnapshot> {
    return this.invokeRoomAction('Resign', roomCode);
  }

  cancelRoom(roomCode: string): Promise<OnlineRoomSnapshot> {
    return this.invokeRoomAction('CancelRoom', roomCode);
  }

  requestRematch(roomCode: string): Promise<OnlineRoomSnapshot> {
    return this.invokeRoomAction('RequestRematch', roomCode);
  }

  async leaveRoom(roomCode?: string): Promise<void> {
    const code = roomCode === undefined ? this.activeRoomCode : normalizeRoomCode(roomCode);
    if (roomCode === undefined || code === this.activeRoomCode || code === this.latestSnapshot?.roomCode) {
      this.activeRoomCode = null;
      this.latestSnapshot = null;
      this.roomRevision++;
    }

    // SignalR group membership is scoped to the old connection during a reconnect.
    if (code && this.getConnectionState() === 'connected') {
      await this.transport.invoke<void>('LeaveRoom', code);
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.activeRoomCode = null;
    this.latestSnapshot = null;
    for (const unsubscribe of this.unsubscribeTransport) unsubscribe();
    this.snapshotListeners.clear();
    this.stateListeners.clear();
    await this.transport.disconnect();
  }

  private invokeRoomAction(method: string, roomCode: string, ...args: unknown[]): Promise<OnlineRoomSnapshot> {
    return this.invokeSnapshot(method, [normalizeRoomCode(roomCode), ...args]);
  }

  private async invokeSnapshot(method: string, args: unknown[], enterRoom = false): Promise<OnlineRoomSnapshot> {
    if (this.disposed) throw new Error('The online session has been disposed.');

    const revision = this.roomRevision;
    await this.transport.connect();
    if (this.disposed || revision !== this.roomRevision) {
      throw new Error('The online session changed while connecting.');
    }

    const previousSnapshot = this.latestSnapshot;
    const snapshot = await this.transport.invoke<OnlineRoomSnapshot>(method, ...args);
    if (this.disposed || revision !== this.roomRevision) return snapshot;

    if (snapshot.roomCode === this.activeRoomCode) {
      // The group broadcast can arrive before the matching hub reply.
      if (this.latestSnapshot === previousSnapshot) this.publishSnapshot(snapshot);
    } else if (enterRoom) {
      this.activeRoomCode = snapshot.roomCode;
      this.roomRevision++;
      this.publishSnapshot(snapshot);
    }

    return snapshot;
  }

  private publishSnapshot(snapshot: OnlineRoomSnapshot): void {
    this.latestSnapshot = snapshot;
    if (snapshot.phase === 'cancelled') {
      this.activeRoomCode = null;
      this.roomRevision++;
    }
    for (const listener of this.snapshotListeners) listener(snapshot);
  }
}

export function getPlayerColorInRoom(snapshot: OnlineRoomSnapshot, playerId: string): PlayerColor | null {
  const id = playerId.toLowerCase();
  if (snapshot.blackSeat?.playerId.toLowerCase() === id) return 'black';
  if (snapshot.whiteSeat?.playerId.toLowerCase() === id) return 'white';
  return null;
}

export function toGameSnapshot(snapshot: OnlineRoomSnapshot): GameSnapshotDto {
  const { gameId, boardType, board, legalMoves, moves, status, clocks, rules } = snapshot;
  return { gameId, boardType, board, legalMoves, moves, status, clocks, rules };
}
