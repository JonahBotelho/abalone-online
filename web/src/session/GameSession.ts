import type {
  AiDifficulty,
  AiSearchMeta,
  BoardType,
  CreateDevGameRequest,
  GameSnapshotDto,
  LegalMoveDto,
  OpeningPreviewDto,
  PlayerColor,
  WasmEngineInfo,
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

export type AiTurnResult = { snapshot: GameSnapshotDto; move: LegalMoveDto; meta: AiSearchMeta };

export interface AiGameSession extends GameSession {
  getEngineInfo(): Promise<WasmEngineInfo>;
  requestAiMove(gameId: string): Promise<AiTurnResult>;
  cancelAiSearch(): void;
  getHumanSide(gameId: string): PlayerColor;
  getDifficulty(gameId: string): AiDifficulty;
}
