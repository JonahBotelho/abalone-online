import type {
  BoardType,
  CreateDevGameRequest,
  GameSnapshotDto,
  OpeningPreviewDto,
  PlayerColor,
} from '../types/game';

export interface GameSession {
  getOpeningPreview(boardType: BoardType): Promise<OpeningPreviewDto>;
  createGame(config: CreateDevGameRequest): Promise<GameSnapshotDto>;
  getGame(gameId: string): Promise<GameSnapshotDto>;
  submitMove(gameId: string, notation: string, expectedTurnNumber: number): Promise<GameSnapshotDto>;
  resign(gameId: string, player?: PlayerColor): Promise<GameSnapshotDto>;
  agreeDraw(gameId: string): Promise<GameSnapshotDto>;
  checkHealth(): Promise<boolean>;
}
