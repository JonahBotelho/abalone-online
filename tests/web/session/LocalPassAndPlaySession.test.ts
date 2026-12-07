import type { GameSession } from '../../../web/src/session/GameSession';
import { ApiError, LocalPassAndPlaySession } from '../../../web/src/session/LocalPassAndPlaySession';
import type { CreateDevGameRequest, GameSnapshotDto } from '../../../web/src/types/game';

const gameId = 'd5210d68-e09e-4eed-a7d0-b9c76fbd41a4';
const gamesPath = '/api/dev/games';
const matchPath = `${gamesPath}/${gameId}`;
const notation = '1:c3d3';

const snapshot = {
  gameId,
  boardType: 'belgian_daisy',
  board: { marbles: { c3: 'black' }, sideToMove: 'black', blackCaptured: 0, whiteCaptured: 0, turnNumber: 0 },
  legalMoves: [{
    notation,
    marbles: ['c3'],
    direction: 'NW',
    targets: ['d3'],
    kind: 'inline',
    pushedMarbles: [],
    ejectedMarble: null,
  }],
  moves: [],
  status: { state: 'in_progress', reason: 'none', winner: null },
  clocks: {
    timePerPlayerSeconds: null,
    incrementSeconds: 0,
    blackRemainingSeconds: null,
    whiteRemainingSeconds: null,
    activeTurnStartedAtUtc: null,
  },
  rules: { moveLimit: 20, enableThreefoldRepetition: false },
} satisfies GameSnapshotDto;

const config: CreateDevGameRequest = {
  boardType: 'belgian_daisy',
  timePerPlayerSeconds: null,
  incrementSeconds: 0,
  moveLimit: 20,
  enableThreefoldRepetition: false,
};

const fetchMock = vi.fn<typeof fetch>();
const session: GameSession = new LocalPassAndPlaySession();

function expectJsonPost(path: string, body: object) {
  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('dev pass-and-play API', () => {
  it('gets the requested opening preview', async () => {
    const opening = { boardType: snapshot.boardType, board: snapshot.board };
    fetchMock.mockResolvedValueOnce(Response.json(opening));

    await expect(session.getOpeningPreview('belgian_daisy')).resolves.toEqual(opening);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/dev/openings/belgian_daisy', undefined);
  });

  it('creates a game with the supplied options and preserves the server snapshot', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(snapshot, { status: 201 }));

    await expect(session.createGame(config)).resolves.toEqual(snapshot);
    expectJsonPost(gamesPath, config);
  });

  it('gets a full game snapshot', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(snapshot));

    await expect(session.getGame(gameId)).resolves.toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(matchPath, undefined);
  });

  it('submits move notation and the current turn, including turn zero', async () => {
    const updated = { ...snapshot, board: { ...snapshot.board, turnNumber: 1 } };
    fetchMock.mockResolvedValueOnce(Response.json(updated));

    await expect(session.submitMove(gameId, notation, 0)).resolves.toEqual(updated);
    expectJsonPost(`${matchPath}/moves`, { notation, expectedTurnNumber: 0 });
  });

  it.each([
    { player: 'white', body: { player: 'white' } },
    { player: undefined, body: {} },
  ] as const)('resigns with an optional player ($player)', async ({ player, body }) => {
    fetchMock.mockResolvedValueOnce(Response.json(snapshot));

    await expect(session.resign(gameId, player)).resolves.toEqual(snapshot);
    expectJsonPost(`${matchPath}/resign`, body);
  });

  it('posts a draw agreement without a body', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(snapshot));

    await expect(session.agreeDraw(gameId)).resolves.toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(`${matchPath}/draw`, { method: 'POST' });
  });

  it('preserves status, code, and message when the server rejects a move', async () => {
    const error = { code: 'turn_mismatch', message: 'The expected turn number does not match the current turn.' };
    fetchMock.mockResolvedValueOnce(Response.json(error, { status: 409 }));

    const result = session.submitMove(gameId, notation, 0);
    await expect(result).rejects.toBeInstanceOf(ApiError);
    await expect(result).rejects.toMatchObject({ status: 409, ...error });
  });

  it('wraps an HTTP error when the server sends no JSON error response', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Service unavailable', {
      status: 503,
      statusText: 'Service Unavailable',
    }));

    const result = session.getGame(gameId);
    await expect(result).rejects.toBeInstanceOf(ApiError);
    await expect(result).rejects.toMatchObject({
      status: 503, code: 'http_error', message: 'Service Unavailable',
    });
  });

  it('checks health without using a cached response', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ status: 'ok' }));

    await expect(session.checkHealth()).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/health', { cache: 'no-store' });
  });

  it('reports an unhealthy backend on both HTTP and network errors', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(session.checkHealth()).resolves.toBe(false);
    await expect(session.checkHealth()).resolves.toBe(false);
  });
});
