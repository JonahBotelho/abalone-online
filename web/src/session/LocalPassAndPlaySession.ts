import type {
  BoardType,
  CreateDevGameRequest,
  ErrorResponse,
  GameSnapshotDto,
  OpeningPreviewDto,
  PlayerColor,
} from '../types/game';
import type { GameSession } from './GameSession';

const DEV_GAMES_PATH = '/api/dev/games';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function isErrorResponse(body: unknown): body is ErrorResponse {
  return typeof body === 'object' && body !== null &&
    'code' in body && typeof body.code === 'string' &&
    'message' in body && typeof body.message === 'string';
}

function gamePath(gameId: string): string {
  return `${DEV_GAMES_PATH}/${encodeURIComponent(gameId)}`;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, options);
  if (response.ok) {
    return response.json();
  }

  const body: unknown = await response.json().catch(() => null);
  if (isErrorResponse(body)) {
    throw new ApiError(response.status, body.code, body.message);
  }

  throw new ApiError(response.status, 'http_error', response.statusText || `HTTP ${response.status}`);
}

function postJson<T>(path: string, body: object): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export class LocalPassAndPlaySession implements GameSession {
  getOpeningPreview(boardType: BoardType): Promise<OpeningPreviewDto> {
    return request(`/api/dev/openings/${boardType}`);
  }

  createGame(config: CreateDevGameRequest): Promise<GameSnapshotDto> {
    return postJson(DEV_GAMES_PATH, config);
  }

  getGame(gameId: string): Promise<GameSnapshotDto> {
    return request(gamePath(gameId));
  }

  submitMove(gameId: string, notation: string, expectedTurnNumber: number): Promise<GameSnapshotDto> {
    return postJson(`${gamePath(gameId)}/moves`, { notation, expectedTurnNumber });
  }

  resign(gameId: string, player?: PlayerColor): Promise<GameSnapshotDto> {
    return postJson(`${gamePath(gameId)}/resign`, { player });
  }

  agreeDraw(gameId: string): Promise<GameSnapshotDto> {
    return request(`${gamePath(gameId)}/draw`, { method: 'POST' });
  }

  async checkHealth(): Promise<boolean> {
    try {
      const response = await fetch('/health', { cache: 'no-store' });
      return response.ok;
    } catch {
      return false;
    }
  }
}
