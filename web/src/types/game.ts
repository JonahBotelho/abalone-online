export type PlayerColor = 'black' | 'white';
export type BoardType = 'standard' | 'belgian_daisy' | 'german_daisy';
export type GameMode = 'local_ai' | 'online' | 'local_pass_and_play';
export type AiDifficulty = 'easy' | 'medium' | 'hard' | 'master';
export type HumanSidePreference = 'black' | 'white' | 'random';
export type HexDirection = 'E' | 'W' | 'NE' | 'NW' | 'SE' | 'SW';
export type MoveKind = 'inline' | 'broadside' | 'sumito' | 'ejection' | 'pass';
export type GameStatusState = 'in_progress' | 'black_won' | 'white_won' | 'draw';
export type GameEndReason =
  | 'none'
  | 'six_ejections'
  | 'move_limit'
  | 'threefold_repetition'
  | 'resignation'
  | 'draw_agreed'
  | 'timeout'
  | 'abandoned';

export type RoomPhase = 'waiting' | 'matching' | 'playing' | 'finished' | 'cancelled';
export type HostColorPreference = 'black' | 'white' | 'random';
export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface BoardDto {
  marbles: Record<string, PlayerColor>;
  sideToMove: PlayerColor;
  blackCaptured: number;
  whiteCaptured: number;
  turnNumber: number;
}

export interface LegalMoveDto {
  notation: string;
  marbles: readonly string[];
  direction: HexDirection;
  targets: readonly string[];
  kind: MoveKind;
  pushedMarbles: readonly string[];
  ejectedMarble: string | null;
}

export interface MoveRecordDto {
  ply: number;
  side: PlayerColor;
  notation: string;
  kind: MoveKind;
  durationSeconds: number;
}

export interface GameStatusDto {
  state: GameStatusState;
  reason: GameEndReason;
  winner: PlayerColor | null;
}

export interface ClockStateDto {
  timePerPlayerSeconds: number | null;
  incrementSeconds: number;
  blackRemainingSeconds: number | null;
  whiteRemainingSeconds: number | null;
  activeTurnStartedAtUtc: string | null;
  moveTimeSeconds?: number | null;
  pausedTurnElapsedSeconds?: number | null;
}

export interface RulesDto {
  moveLimit: number | null;
  enableThreefoldRepetition: boolean;
}

export interface GameSnapshotDto {
  gameId: string;
  boardType: BoardType;
  board: BoardDto;
  legalMoves: readonly LegalMoveDto[];
  moves: readonly MoveRecordDto[];
  status: GameStatusDto;
  clocks: ClockStateDto;
  rules: RulesDto;
}

export interface CreateRoomRequest {
  displayName: string;
  hostColor?: HostColorPreference;
  boardType?: BoardType;
  timePerPlayerSeconds?: number | null;
  incrementSeconds?: number | null;
  moveTimeSeconds?: number | null;
  moveLimit?: number | null;
}

export interface RoomSeatDto {
  playerId: string;
  displayName: string;
  color: PlayerColor;
  isConnected: boolean;
  disconnectedAtUtc: string | null;
  graceExpiresAtUtc: string | null;
}

export interface DrawOfferDto {
  offeredByPlayerId: string;
  offeredByColor: PlayerColor;
  offeredAtUtc: string;
}

export interface RoomEventDto {
  id: string;
  message: string;
  timestampUtc: string;
}

export interface OnlineRoomSnapshot extends GameSnapshotDto {
  roomCode: string;
  phase: RoomPhase;
  blackSeat: RoomSeatDto | null;
  whiteSeat: RoomSeatDto | null;
  pendingDrawOffer: DrawOfferDto | null;
  rematchReadyPlayerIds: readonly string[];
  events: readonly RoomEventDto[];
  recoveryExpiresAtUtc?: string | null;
  matchMode?: 'private' | 'unranked' | 'ranked';
  readyExpiresAtUtc?: string | null;
}

export interface RoomSummaryDto {
  roomCode: string;
  phase: RoomPhase;
  boardType: BoardType;
  hasOpenSeat: boolean;
  hostDisplayName: string | null;
}

export interface OpeningPreviewDto {
  boardType: BoardType;
  board: BoardDto;
}

export interface CreateDevGameRequest {
  boardType?: BoardType;
  timePerPlayerSeconds?: number | null;
  incrementSeconds?: number | null;
  moveLimit?: number | null;
  enableThreefoldRepetition?: boolean;
  moveTimeSeconds?: number | null;
  aiDifficulty?: AiDifficulty;
  humanSide?: HumanSidePreference;
}

export interface WasmEngineInfo {
  mode: 'mt' | 'st';
  threaded: boolean;
  maxThreads: number;
  fallbackReason: string | null;
}

export interface AiSearchMeta {
  score: number;
  nodes: number;
  completedDepth: number;
  timedOut: boolean;
  elapsedMs: number;
  presetId: string;
  decisionSource: 'opening_random' | 'search' | 'timeout_partial' | 'fallback';
}

export interface ErrorResponse {
  code: string;
  message: string;
}
