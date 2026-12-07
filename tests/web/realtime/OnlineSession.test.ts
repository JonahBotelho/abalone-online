import {
  extractRoomCodeFromPath,
  getOrCreatePlayerId,
  getSavedDisplayName,
  normalizeRoomCode,
  saveDisplayName,
} from '../../../web/src/realtime/playerIdentity';
import {
  HubCallError,
  parseHubError,
  wakeUpBackend,
  type OnlineTransport,
} from '../../../web/src/realtime/signalrClient';
import { getPlayerColorInRoom, OnlineSession, toGameSnapshot } from '../../../web/src/session/OnlineSession';
import type {
  ConnectionState,
  CreateRoomRequest,
  OnlineRoomSnapshot,
  RoomSummaryDto,
} from '../../../web/src/types/game';

const playerId = '17b7c03b-9f5d-4ba6-829d-003c1d913a8d';
const guestId = '8667826a-496e-4253-973b-9b55e9cc0869';
const roomCode = 'K7M4P2';
const formattedCode = ' k7m-4p2 ';
const timestampUtc = '2026-12-07T14:00:00+00:00';
const snapshot = {
  roomCode,
  gameId: 'b0c50633-c14f-47b1-a66e-a948b5016b82',
  phase: 'waiting',
  boardType: 'belgian_daisy',
  blackSeat: {
    playerId,
    displayName: 'Host',
    color: 'black',
    isConnected: true,
    disconnectedAtUtc: null,
    graceExpiresAtUtc: null,
  },
  whiteSeat: null,
  board: { marbles: { c3: 'black' }, sideToMove: 'black', blackCaptured: 0, whiteCaptured: 0, turnNumber: 0 },
  legalMoves: [{
    notation: '1:c3d3', marbles: ['c3'], direction: 'NW', targets: ['d3'],
    kind: 'inline', pushedMarbles: [], ejectedMarble: null,
  }],
  moves: [],
  status: { state: 'in_progress', reason: 'none', winner: null },
  clocks: {
    timePerPlayerSeconds: 300,
    incrementSeconds: 3,
    blackRemainingSeconds: 300,
    whiteRemainingSeconds: 300,
    activeTurnStartedAtUtc: null,
    moveTimeSeconds: 15,
  },
  rules: { moveLimit: null, enableThreefoldRepetition: true },
  pendingDrawOffer: null,
  rematchReadyPlayerIds: [],
  events: [{ id: '1', message: 'Host created the room', timestampUtc }],
} satisfies OnlineRoomSnapshot;

const playing: OnlineRoomSnapshot = {
  ...snapshot,
  phase: 'playing',
  whiteSeat: { ...snapshot.blackSeat, playerId: guestId, displayName: 'Guest', color: 'white' },
  clocks: { ...snapshot.clocks, activeTurnStartedAtUtc: timestampUtc },
};

const cancelled: OnlineRoomSnapshot = { ...snapshot, phase: 'cancelled' };
const request: CreateRoomRequest = {
  displayName: 'Host', hostColor: 'black', boardType: 'belgian_daisy',
  timePerPlayerSeconds: 300, incrementSeconds: 3, moveTimeSeconds: 15, moveLimit: null,
};

class FakeTransport implements OnlineTransport {
  private readonly stateListeners = new Set<(state: ConnectionState) => void>();
  private readonly roomListeners = new Set<(snapshot: OnlineRoomSnapshot) => void>();
  private readonly reconnectListeners = new Set<() => void>();
  private state: ConnectionState = 'disconnected';

  readonly connect = vi.fn(async () => { this.setState('connected'); });
  readonly disconnect = vi.fn(async () => { this.setState('disconnected'); });
  readonly call = vi.fn<(method: string, ...args: unknown[]) => Promise<unknown>>();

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

  async invoke<T>(method: string, ...args: unknown[]): Promise<T> {
    if (this.state !== 'connected') throw new Error('Transport was not connected');
    return (await this.call(method, ...args)) as T;
  }

  setState(state: ConnectionState): void {
    if (this.state === state) return;
    this.state = state;
    for (const listener of this.stateListeners) listener(state);
  }

  push(room: OnlineRoomSnapshot): void {
    for (const listener of this.roomListeners) listener(room);
  }

  reconnect(): void {
    this.setState('connected');
    for (const listener of this.reconnectListeners) listener();
  }
}

function memoryStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() { return entries.size; },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => { entries.delete(key); },
    setItem: (key, value) => { entries.set(key, value); },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('player identity and room links', () => {
  it('normalizes manually entered room codes', () => {
    expect(normalizeRoomCode(' k7m \t-4p2\n')).toBe(roomCode);
  });

  it.each([
    ['/rOoM/k7m4p2', roomCode],
    ['/room/aB12/', 'AB12'],
    ['/room/abcd0123efgh', 'ABCD0123EFGH'],
    ['/room/abc', null],
    ['/room/abcd0123efghi', null],
    ['/room/ab-cd', null],
    ['/room/ab_cd', null],
    ['/room/abcd/extra', null],
    ['/rooms/abcd', null],
    ['/prefix/room/abcd', null],
    ['/room/', null],
  ])('extracts a code from %s', (path, expected) => {
    expect(extractRoomCodeFromPath(path)).toBe(expected);
  });

  it('creates and persists a valid UUID and reuses a previously stored UUID', () => {
    const storage = memoryStorage();
    const id = getOrCreatePlayerId(storage);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(storage.getItem('abalone-player-id')).toBe(id);
    expect(getOrCreatePlayerId(storage)).toBe(id);

    storage.setItem('abalone-player-id', playerId);
    expect(getOrCreatePlayerId(storage)).toBe(playerId);
  });

  it('uses a stable in-memory ID when storage reads or writes throw', () => {
    const storage = memoryStorage();
    storage.setItem = () => { throw new Error('Quota exceeded'); };
    const id = getOrCreatePlayerId(storage);
    expect(getOrCreatePlayerId(storage)).toBe(id);
    storage.getItem = () => { throw new Error('Storage blocked'); };
    expect(getOrCreatePlayerId(storage)).toBe(id);
    expect(saveDisplayName(' Guest ', storage)).toBe('Guest');
    expect(getSavedDisplayName(storage)).toBe('Player');
  });

  it('defaults to browser storage and trims, caps, and persists display names', () => {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    expect(getSavedDisplayName()).toBe('Player');
    expect(saveDisplayName('  A very long display name for a guest  ')).toBe('A very long display name');
    expect(storage.getItem('abalone-display-name')).toBe('A very long display name');
    expect(getSavedDisplayName()).toBe('A very long display name');
    expect(saveDisplayName('   ')).toBe('Player');
    expect(getSavedDisplayName()).toBe('Player');
  });
});

describe('SignalR errors', () => {
  it.each([
    "An unexpected error occurred invoking 'SubmitMove' on the server. HubException: ",
    "Failed to invoke 'SubmitMove' due to an error on the server. HubException: ",
    'HubException: ',
    '',
  ])('extracts a server error code and preserves colons in the message (%s)', (prefix) => {
    const error = parseHubError(new Error(`${prefix}turn_mismatch:Expected turn: 4.`));
    expect(error).toBeInstanceOf(HubCallError);
    expect(error).toMatchObject({ code: 'turn_mismatch', message: 'Expected turn: 4.' });
  });

  it('preserves network errors and already parsed hub errors', () => {
    const original = new Error('The connection was closed.');
    const parsed = parseHubError(original);
    expect(parsed).toMatchObject({ code: 'hub_error', message: original.message, cause: original });
    expect(parseHubError(parsed)).toBe(parsed);
  });
});

describe('backend wake-up', () => {
  it('checks the configured health URL and retries a cold-start response', async () => {
    vi.useFakeTimers();
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.test/');
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = wakeUpBackend();
    await vi.advanceTimersByTimeAsync(1000);
    await expect(result).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith('https://api.example.test/health', {
      cache: 'no-store', signal: expect.any(AbortSignal),
    });
  });

  it('aborts stalled attempts and resolves false when the backend never responds', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>((_, options) => new Promise((_, reject) => {
      options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
    }));
    vi.stubGlobal('fetch', fetchMock);

    const result = wakeUpBackend('');
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([url, options]) => url === '/health' && options?.signal?.aborted)).toBe(true);
  });
});

describe('OnlineSession', () => {
  let transport: FakeTransport;
  let session: OnlineSession;

  beforeEach(() => {
    transport = new FakeTransport();
    session = new OnlineSession(playerId, transport);
  });

  async function createRoom() {
    transport.call.mockResolvedValueOnce(snapshot);
    return session.createRoom(request);
  }

  it('connects before creating a room and replays the current snapshot to new subscribers', async () => {
    const listener = vi.fn();
    session.subscribe(listener);

    await expect(createRoom()).resolves.toBe(snapshot);

    expect(session.getPlayerId()).toBe(playerId);
    expect(transport.connect).toHaveBeenCalledOnce();
    expect(transport.call).toHaveBeenCalledExactlyOnceWith('CreateRoom', request);
    expect(listener).toHaveBeenCalledExactlyOnceWith(snapshot);
    const lateListener = vi.fn();
    session.subscribe(lateListener);
    expect(lateListener).toHaveBeenCalledExactlyOnceWith(snapshot);
  });

  it('connects before joining with a normalized room code and receives room broadcasts', async () => {
    const listener = vi.fn();
    const unsubscribe = session.subscribe(listener);
    transport.call.mockResolvedValueOnce(playing);

    await expect(session.joinRoom(formattedCode, 'Guest')).resolves.toBe(playing);
    expect(transport.connect).toHaveBeenCalledOnce();
    expect(transport.call).toHaveBeenCalledExactlyOnceWith('JoinRoom', roomCode, 'Guest');

    const update = { ...playing, pendingDrawOffer: { offeredByPlayerId: playerId, offeredByColor: 'black', offeredAtUtc: timestampUtc } } satisfies OnlineRoomSnapshot;
    transport.push({ ...update, roomCode: 'OTHER1' });
    transport.push(update);
    expect(listener.mock.calls).toEqual([[playing], [update]]);

    unsubscribe();
    transport.push(playing);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('re-syncs the active room after reconnect and emits the authoritative snapshot', async () => {
    await createRoom();
    const listener = vi.fn();
    session.subscribe(listener);
    const stateListener = vi.fn();
    const unsubscribe = session.onConnectionStateChange(stateListener);

    transport.setState('reconnecting');
    expect(session.getConnectionState()).toBe('reconnecting');
    transport.call.mockResolvedValueOnce(playing);
    transport.reconnect();

    await vi.waitFor(() => expect(listener).toHaveBeenLastCalledWith(playing));
    expect(transport.call).toHaveBeenLastCalledWith('SyncRoom', roomCode);
    expect(stateListener.mock.calls).toEqual([['reconnecting'], ['connected']]);
    expect(session.getConnectionState()).toBe('connected');
    unsubscribe();
    transport.setState('disconnected');
    expect(stateListener).toHaveBeenCalledTimes(2);
  });

  it('uses explicit SyncRoom to open a room and tracks the returned room code', async () => {
    const listener = vi.fn();
    session.subscribe(listener);
    transport.call.mockResolvedValueOnce(playing);

    await expect(session.syncRoom(formattedCode)).resolves.toBe(playing);
    expect(transport.call).toHaveBeenCalledExactlyOnceWith('SyncRoom', roomCode);
    expect(listener).toHaveBeenCalledExactlyOnceWith(playing);
    await session.leaveRoom();
    expect(transport.call).toHaveBeenLastCalledWith('LeaveRoom', roomCode);
  });

  it.each([
    ['SubmitMove', ['1:c3d3', 0], (s: OnlineSession) => s.submitMove(formattedCode, '1:c3d3', 0)],
    ['OfferDraw', [], (s: OnlineSession) => s.offerDraw(formattedCode)],
    ['RespondDraw', [false], (s: OnlineSession) => s.respondDraw(formattedCode, false)],
    ['Resign', [], (s: OnlineSession) => s.resign(formattedCode)],
    ['RequestRematch', [], (s: OnlineSession) => s.requestRematch(formattedCode)],
  ] as const)('invokes %s with the server argument order and publishes the reply', async (method, args, run) => {
    await createRoom();
    const listener = vi.fn();
    session.subscribe(listener);
    transport.call.mockResolvedValueOnce(playing);

    await expect(run(session)).resolves.toBe(playing);
    expect(transport.call).toHaveBeenLastCalledWith(method, roomCode, ...args);
    expect(listener.mock.calls).toEqual([[snapshot], [playing]]);
  });

  it('preserves a newer group broadcast received before a hub reply', async () => {
    await createRoom();
    const listener = vi.fn();
    session.subscribe(listener);
    const newer = { ...playing, board: { ...playing.board, turnNumber: 2 } };
    transport.call.mockImplementationOnce(async () => {
      transport.push(playing);
      transport.push(newer);
      return playing;
    });

    await session.submitMove(roomCode, '1:c3d3', 0);
    expect(listener.mock.calls).toEqual([[snapshot], [playing], [newer]]);
  });

  it('leaves the active room and ignores its broadcasts and later reconnects', async () => {
    await createRoom();
    const listener = vi.fn();
    session.subscribe(listener);

    await session.leaveRoom();
    expect(transport.call).toHaveBeenLastCalledWith('LeaveRoom', roomCode);
    transport.push(playing);
    transport.reconnect();

    expect(listener).toHaveBeenCalledExactlyOnceWith(snapshot);
    expect(transport.call).toHaveBeenCalledTimes(2);
    const lateListener = vi.fn();
    session.subscribe(lateListener);
    expect(lateListener).not.toHaveBeenCalled();
  });

  it('ignores a pending reconnect reply when the player leaves during the sync', async () => {
    await createRoom();
    const listener = vi.fn();
    session.subscribe(listener);
    let completeSync!: (room: OnlineRoomSnapshot) => void;
    transport.call.mockReturnValueOnce(new Promise((resolve) => { completeSync = resolve; }));
    transport.reconnect();
    await vi.waitFor(() => expect(transport.call).toHaveBeenLastCalledWith('SyncRoom', roomCode));

    await session.leaveRoom(formattedCode);
    completeSync(playing);
    await new Promise((resolve) => setTimeout(resolve, 0));
    transport.reconnect();
    expect(listener).toHaveBeenCalledExactlyOnceWith(snapshot);
    expect(transport.call).toHaveBeenCalledTimes(3);
  });

  it.each(['reply', 'broadcast'] as const)('stops reconnect sync after cancellation by %s', async (source) => {
    await createRoom();
    const listener = vi.fn();
    session.subscribe(listener);

    if (source === 'reply') {
      transport.call.mockResolvedValueOnce(cancelled);
      await expect(session.cancelRoom(formattedCode)).resolves.toBe(cancelled);
      expect(transport.call).toHaveBeenLastCalledWith('CancelRoom', roomCode);
    } else {
      transport.push(cancelled);
    }

    const callCount = transport.call.mock.calls.length;
    transport.reconnect();
    expect(listener.mock.calls).toEqual([[snapshot], [cancelled]]);
    expect(transport.call).toHaveBeenCalledTimes(callCount);
  });

  it('preserves the active room when cancellation is rejected', async () => {
    await createRoom();
    const error = new HubCallError('not_room_host', 'Only the host can cancel a room.');
    transport.call.mockRejectedValueOnce(error);
    await expect(session.cancelRoom(roomCode)).rejects.toBe(error);

    transport.call.mockResolvedValueOnce(snapshot);
    transport.reconnect();
    await vi.waitFor(() => expect(transport.call).toHaveBeenLastCalledWith('SyncRoom', roomCode));
  });

  it('unsubscribes from transport events and disconnects on disposal', async () => {
    await createRoom();
    const listener = vi.fn();
    const stateListener = vi.fn();
    session.subscribe(listener);
    session.onConnectionStateChange(stateListener);

    await session.dispose();
    await session.dispose();
    expect(transport.disconnect).toHaveBeenCalledOnce();
    expect(session.getConnectionState()).toBe('disconnected');
    transport.push(playing);
    transport.reconnect();
    expect(listener).toHaveBeenCalledExactlyOnceWith(snapshot);
    expect(stateListener).not.toHaveBeenCalled();
    expect(transport.call).toHaveBeenCalledTimes(1);
  });

  it('looks up room summaries with REST and treats only a 404 as missing', async () => {
    const roomSummary: RoomSummaryDto = {
      roomCode, phase: 'waiting', boardType: 'belgian_daisy', hasOpenSeat: true, hostDisplayName: 'Host',
    };
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(roomSummary))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    session = new OnlineSession(playerId, transport, 'https://api.example.test/');

    await expect(session.getRoomSummary(formattedCode)).resolves.toEqual(roomSummary);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`https://api.example.test/api/rooms/${roomCode}`);
    await expect(session.getRoomSummary(roomCode)).resolves.toBeNull();
    await expect(session.getRoomSummary(roomCode)).rejects.toThrow('HTTP 503');
    expect(transport.connect).not.toHaveBeenCalled();
  });
});

describe('room snapshot helpers', () => {
  it('returns the seated color or null for a player without a seat', () => {
    expect(getPlayerColorInRoom(playing, playerId.toUpperCase())).toBe('black');
    expect(getPlayerColorInRoom(playing, guestId)).toBe('white');
    expect(getPlayerColorInRoom(snapshot, guestId)).toBeNull();
    expect(getPlayerColorInRoom({ ...snapshot, blackSeat: null }, playerId)).toBeNull();
  });

  it('maps the shared game fields, preserving server legal moves, history, clocks, and outcome', () => {
    const ended: OnlineRoomSnapshot = {
      ...playing,
      phase: 'finished',
      status: { state: 'black_won', reason: 'abandoned', winner: 'black' },
      moves: [{ ply: 1, side: 'black', notation: '1:c3d3', kind: 'inline', durationSeconds: 2 }],
    };
    const game = toGameSnapshot(ended);
    expect(game).toStrictEqual({
      gameId: ended.gameId, boardType: ended.boardType, board: ended.board,
      legalMoves: ended.legalMoves, moves: ended.moves, status: ended.status,
      clocks: ended.clocks, rules: ended.rules,
    });
    expect(game.legalMoves).toBe(ended.legalMoves);
    expect(game.moves).toBe(ended.moves);
  });
});
