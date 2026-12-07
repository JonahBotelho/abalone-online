import { SearchCancelledError, WorkerAiClient, type AiEngineClient } from '../ai/aiClient';
import type { WasmSearchOutput } from '../ai/wasmEngineCore';
import {
  boardMarblesToCells, cellsToBoardMarbles, DIRECTION_TO_IDX, getOpeningBoardDto, getPositionKey,
  NOTATION_TO_INDEX, playerToWasm, resolveDifficultyPreset, type RawWasmMove,
} from '../ai/wasmProtocol';
import type {
  AiDifficulty, AiSearchMeta, BoardDto, BoardType, ClockStateDto, CreateDevGameRequest,
  GameEndReason, GameSnapshotDto, GameStatusDto, LegalMoveDto, PlayerColor, RulesDto,
} from '../types/game';
import type { AiGameSession, AiTurnResult } from './GameSession';
import { ApiError } from './LocalPassAndPlaySession';

interface LocalGame {
  snapshot: GameSnapshotDto;
  cells: Uint8Array;
  humanSide: PlayerColor;
  difficulty: AiDifficulty;
  turnStartedAt: number;
  repetitions: Map<string, number>;
  previousMoves: Map<string, RawWasmMove>;
  generation: number;
  rejectSearch?: (error: SearchCancelledError) => void;
  pendingMove?: { acceptedAt: number };
}

interface LocalAiSessionOptions {
  client?: AiEngineClient;
  nowMs?: () => number;
  random?: () => number;
}

const IN_PROGRESS: GameStatusDto = { state: 'in_progress', reason: 'none', winner: null };
const SEARCH_CAP_MS: Record<AiDifficulty, number> = { easy: 2000, medium: 2000, hard: 4000, master: 6000 };

function opposite(player: PlayerColor): PlayerColor {
  return player === 'black' ? 'white' : 'black';
}

function scoresOf(board: BoardDto): [number, number] {
  return [board.blackCaptured, board.whiteCaptured];
}

function outcome(reason: GameEndReason, winner: PlayerColor | null): GameStatusDto {
  return { state: winner === null ? 'draw' : `${winner}_won`, reason, winner };
}

function evaluateOutcome(board: BoardDto, rules: RulesDto, occurrences: number): GameStatusDto {
  const { blackCaptured, whiteCaptured, turnNumber } = board;
  if (blackCaptured >= 6) return outcome('six_ejections', 'black');
  if (whiteCaptured >= 6) return outcome('six_ejections', 'white');
  if (rules.enableThreefoldRepetition && occurrences >= 3) return outcome('threefold_repetition', null);
  if (rules.moveLimit !== null && turnNumber >= rules.moveLimit) {
    const leader = blackCaptured === whiteCaptured ? null : blackCaptured > whiteCaptured ? 'black' : 'white';
    return outcome('move_limit', leader);
  }
  return IN_PROGRESS;
}

function remainingSeconds(clocks: ClockStateDto, player: PlayerColor): number | null {
  return player === 'black' ? clocks.blackRemainingSeconds : clocks.whiteRemainingSeconds;
}

function settleClock(
  clocks: ClockStateDto, player: PlayerColor, elapsed: number, increment: number, nextTurnAt: number | null,
): ClockStateDto {
  const remaining = remainingSeconds(clocks, player);
  const settled = remaining === null ? null : Math.max(0, remaining - elapsed) + increment;
  return {
    ...clocks,
    blackRemainingSeconds: player === 'black' ? settled : clocks.blackRemainingSeconds,
    whiteRemainingSeconds: player === 'white' ? settled : clocks.whiteRemainingSeconds,
    activeTurnStartedAtUtc: nextTurnAt === null || (clocks.timePerPlayerSeconds === null && clocks.moveTimeSeconds == null)
      ? null : new Date(nextTurnAt).toISOString(),
  };
}

function rawMove(move: LegalMoveDto): RawWasmMove {
  return {
    count: move.marbles.length,
    dirIdx: DIRECTION_TO_IDX[move.direction],
    isInline: move.kind !== 'broadside',
    marbles: move.marbles.map(notation => NOTATION_TO_INDEX[notation]),
  };
}

function matchMove(moves: readonly LegalMoveDto[], raw: RawWasmMove): LegalMoveDto | undefined {
  return moves.find(move =>
    DIRECTION_TO_IDX[move.direction] === raw.dirIdx && move.marbles.length === raw.count &&
    move.marbles.every(notation => raw.marbles.includes(NOTATION_TO_INDEX[notation])),
  );
}

function validateOptions(config: CreateDevGameRequest): void {
  const options = [
    [config.timePerPlayerSeconds, 1, 'invalid_time_per_player', 'Time per player must be positive or null.'],
    [config.incrementSeconds, 0, 'invalid_increment', 'Increment cannot be negative.'],
    [config.moveTimeSeconds, 1, 'invalid_move_time', 'Move time must be positive or null.'],
    [config.moveLimit, 1, 'invalid_move_limit', 'Move limit must be positive or null.'],
  ] as const;
  for (const [value, minimum, code, message] of options) {
    if (value != null && (!Number.isInteger(value) || value < minimum)) throw new ApiError(400, code, message);
  }
}

export class LocalAiSession implements AiGameSession {
  private readonly client: AiEngineClient;
  private readonly nowMs: () => number;
  private readonly random: () => number;
  private game?: LocalGame;
  private creation = 0;

  constructor({ client = new WorkerAiClient(), nowMs = Date.now, random = Math.random }: LocalAiSessionOptions = {}) {
    this.client = client;
    this.nowMs = nowMs;
    this.random = random;
  }

  async getOpeningPreview(boardType: BoardType) {
    return { boardType, board: getOpeningBoardDto(boardType) };
  }

  async createGame(config: CreateDevGameRequest): Promise<GameSnapshotDto> {
    validateOptions(config);
    if (this.creation > 0) this.cancelAiSearch();
    this.game = undefined;
    const creation = ++this.creation;
    const boardType = config.boardType ?? 'standard';
    const board = getOpeningBoardDto(boardType);
    const side = config.humanSide ?? 'black';
    const humanSide = side === 'random' ? (this.random() < 0.5 ? 'black' : 'white') : side;
    const cells = boardMarblesToCells(board.marbles);
    const legalMoves = await this.client.legalMoves(cells, scoresOf(board), playerToWasm(board.sideToMove));
    if (creation !== this.creation) throw new SearchCancelledError();

    const timePerPlayerSeconds = config.timePerPlayerSeconds ?? null;
    const moveTimeSeconds = config.moveTimeSeconds ?? null;
    const turnStartedAt = this.nowMs();
    const snapshot: GameSnapshotDto = {
      gameId: crypto.randomUUID(), boardType, board, legalMoves, moves: [], status: IN_PROGRESS,
      rules: { moveLimit: config.moveLimit ?? null, enableThreefoldRepetition: config.enableThreefoldRepetition ?? true },
      clocks: {
        timePerPlayerSeconds, moveTimeSeconds, incrementSeconds: config.incrementSeconds ?? 0,
        blackRemainingSeconds: timePerPlayerSeconds, whiteRemainingSeconds: timePerPlayerSeconds,
        activeTurnStartedAtUtc: timePerPlayerSeconds === null && moveTimeSeconds === null
          ? null : new Date(turnStartedAt).toISOString(),
      },
    };
    this.game = {
      snapshot, cells, humanSide, difficulty: config.aiDifficulty ?? 'medium', turnStartedAt,
      repetitions: new Map([[getPositionKey(cells, board.sideToMove), 1]]), previousMoves: new Map(), generation: 0,
    };
    return snapshot;
  }

  async getGame(gameId: string): Promise<GameSnapshotDto> {
    const game = this.findGame(gameId);
    await this.checkTimeout(game, this.nowMs());
    return game.snapshot;
  }

  async submitMove(gameId: string, notation: string, expectedTurnNumber: number): Promise<GameSnapshotDto> {
    const game = this.findGame(gameId);
    const now = this.nowMs();
    if (await this.checkTimeout(game, now)) return game.snapshot;
    this.ensureInProgress(game);
    if (game.snapshot.board.turnNumber !== expectedTurnNumber) {
      throw new ApiError(409, 'turn_mismatch', 'The expected turn number does not match the current turn.');
    }
    const move = game.snapshot.legalMoves.find(candidate => candidate.notation === notation);
    if (!move) throw new ApiError(400, 'illegal_move', 'The notation does not identify a legal move on this board.');
    this.ensureTurnAvailable(game);
    return this.applyMove(game, move, now, game.generation);
  }

  getEngineInfo() {
    return this.client.init();
  }

  getHumanSide(gameId: string): PlayerColor {
    return this.findGame(gameId).humanSide;
  }

  getDifficulty(gameId: string): AiDifficulty {
    return this.findGame(gameId).difficulty;
  }

  async requestAiMove(gameId: string): Promise<AiTurnResult> {
    const game = this.findGame(gameId);
    await this.checkTimeout(game, this.nowMs());
    this.ensureInProgress(game);
    this.ensureTurnAvailable(game);
    if (game.snapshot.board.sideToMove === game.humanSide) {
      throw new ApiError(409, 'not_ai_turn', 'It is the human player’s turn.');
    }

    const generation = game.generation;
    let rejectSearch!: (error: SearchCancelledError) => void;
    const cancelled = new Promise<never>((_, reject) => { rejectSearch = reject; });
    game.rejectSearch = rejectSearch;
    try {
      return await Promise.race([cancelled, this.playAiTurn(game, generation)]);
    } finally {
      if (game.rejectSearch === rejectSearch) game.rejectSearch = undefined;
    }
  }

  cancelAiSearch(): void {
    const game = this.game;
    if (game) {
      game.generation++;
      game.rejectSearch?.(new SearchCancelledError());
      game.rejectSearch = undefined;
      game.pendingMove = undefined;
    }
    this.client.cancelAndReset();
  }

  async resign(gameId: string, player?: PlayerColor): Promise<GameSnapshotDto> {
    const game = this.findGame(gameId);
    return this.finish(game, outcome('resignation', opposite(player ?? game.humanSide)));
  }

  async agreeDraw(gameId: string): Promise<GameSnapshotDto> {
    return this.finish(this.findGame(gameId), outcome('draw_agreed', null));
  }

  async checkHealth(): Promise<boolean> {
    return true;
  }

  private findGame(gameId: string): LocalGame {
    if (this.game?.snapshot.gameId !== gameId) throw new ApiError(404, 'game_not_found', 'The game was not found.');
    return this.game;
  }

  private ensureInProgress(game: LocalGame): void {
    if (game.snapshot.status.state !== 'in_progress') throw new ApiError(409, 'game_ended', 'The game has already ended.');
  }

  private ensureTurnAvailable(game: LocalGame): void {
    if (game.pendingMove || game.rejectSearch) throw new ApiError(409, 'turn_busy', 'A move is already in progress.');
  }

  private ensureCurrent(game: LocalGame, generation: number): void {
    if (this.game !== game || game.generation !== generation) throw new SearchCancelledError();
  }

  private elapsedSeconds(game: LocalGame, now: number): number {
    return Math.max(0, ((game.pendingMove?.acceptedAt ?? now) - game.turnStartedAt) / 1000);
  }

  private turnLimit(game: LocalGame): number {
    const { board, clocks } = game.snapshot;
    return Math.min(remainingSeconds(clocks, board.sideToMove) ?? Infinity, clocks.moveTimeSeconds ?? Infinity);
  }

  private async checkTimeout(game: LocalGame, now: number): Promise<boolean> {
    if (game.snapshot.status.state !== 'in_progress' || game.pendingMove) return false;
    const elapsed = this.elapsedSeconds(game, now);
    const side = game.snapshot.board.sideToMove;
    const playerRemaining = remainingSeconds(game.snapshot.clocks, side);

    if (playerRemaining !== null && elapsed >= playerRemaining) {
      if (game.rejectSearch) this.cancelAiSearch();
      this.endGame(game, elapsed, outcome('timeout', opposite(side)));
      return true;
    }

    const moveLimit = game.snapshot.clocks.moveTimeSeconds;
    if (moveLimit != null && elapsed >= moveLimit) {
      if (game.rejectSearch) this.cancelAiSearch();
      const generation = game.generation;
      const pending = { acceptedAt: now };
      game.pendingMove = pending;
      try {
        const { snapshot } = game;
        const nextSide = opposite(side);
        const board: BoardDto = {
          ...snapshot.board,
          sideToMove: nextSide,
          turnNumber: snapshot.board.turnNumber + 1,
        };
        const key = getPositionKey(game.cells, nextSide);
        const occurrences = (game.repetitions.get(key) ?? 0) + 1;
        const status = evaluateOutcome(board, snapshot.rules, occurrences);
        const inProgress = status.state === 'in_progress';
        const legalMoves = inProgress
          ? await this.client.legalMoves(game.cells, scoresOf(board), playerToWasm(nextSide))
          : [];
        if (this.game !== game || game.generation !== generation) return true;

        game.repetitions.set(key, occurrences);
        game.turnStartedAt = now;
        game.snapshot = {
          ...snapshot,
          board,
          status,
          legalMoves,
          clocks: settleClock(snapshot.clocks, side, elapsed, 0, inProgress ? now : null),
          moves: [
            ...snapshot.moves,
            {
              ply: board.turnNumber,
              side,
              notation: 'PASS',
              kind: 'pass',
              durationSeconds: Math.round(elapsed * 1000) / 1000,
            },
          ],
        };
        return true;
      } finally {
        if (game.pendingMove === pending) game.pendingMove = undefined;
      }
    }

    return false;
  }

  private async finish(game: LocalGame, status: GameStatusDto): Promise<GameSnapshotDto> {
    const now = this.nowMs();
    await this.checkTimeout(game, now);
    if (game.snapshot.status.state !== 'in_progress') return game.snapshot;
    const elapsed = this.elapsedSeconds(game, now);
    this.cancelAiSearch();
    this.endGame(game, elapsed, status);
    return game.snapshot;
  }

  private endGame(game: LocalGame, elapsed: number, status: GameStatusDto): void {
    const { snapshot } = game;
    game.snapshot = {
      ...snapshot, status, legalMoves: [], clocks: settleClock(snapshot.clocks, snapshot.board.sideToMove, elapsed, 0, null),
    };
  }

  private async applyMove(game: LocalGame, move: LegalMoveDto, now: number, generation: number): Promise<GameSnapshotDto> {
    const { snapshot } = game;
    const pending = { acceptedAt: now };
    game.pendingMove = pending;
    const elapsed = this.elapsedSeconds(game, now);
    const side = snapshot.board.sideToMove;
    const raw = rawMove(move);
    try {
      const result = await this.client.applyMove(game.cells, scoresOf(snapshot.board), playerToWasm(side), raw.marbles, raw.dirIdx);
      this.ensureCurrent(game, generation);
      if (!result.legal) throw new ApiError(400, 'illegal_move', 'Sumito-Q rejected the selected move.');

      const board: BoardDto = {
        marbles: cellsToBoardMarbles(result.cells), sideToMove: opposite(side),
        blackCaptured: result.scores[0], whiteCaptured: result.scores[1], turnNumber: snapshot.board.turnNumber + 1,
      };
      const key = getPositionKey(result.cells, board.sideToMove);
      const occurrences = (game.repetitions.get(key) ?? 0) + 1;
      const status = evaluateOutcome(board, snapshot.rules, occurrences);
      const inProgress = status.state === 'in_progress';
      const legalMoves = inProgress ? await this.client.legalMoves(result.cells, result.scores, playerToWasm(board.sideToMove)) : [];
      this.ensureCurrent(game, generation);

      const turnStartedAt = this.nowMs();
      const nextSnapshot: GameSnapshotDto = {
        ...snapshot, board, status, legalMoves,
        clocks: settleClock(snapshot.clocks, side, elapsed, inProgress ? snapshot.clocks.incrementSeconds : 0,
          inProgress ? turnStartedAt : null),
        moves: [...snapshot.moves, {
          ply: board.turnNumber, side, notation: move.notation, kind: move.kind, durationSeconds: Math.round(elapsed * 1000) / 1000,
        }],
      };
      if (move.kind === 'ejection') game.previousMoves.clear();
      else if (move.kind !== 'sumito') game.previousMoves.set(getPositionKey(game.cells, side), raw);
      game.repetitions.set(key, occurrences);
      game.turnStartedAt = turnStartedAt;
      game.cells = result.cells;
      game.snapshot = nextSnapshot;
      return nextSnapshot;
    } finally {
      if (game.pendingMove === pending) game.pendingMove = undefined;
    }
  }

  private async playAiTurn(game: LocalGame, generation: number): Promise<AiTurnResult> {
    const { board, boardType, legalMoves, rules } = game.snapshot;
    if (legalMoves.length === 0) throw new ApiError(409, 'no_legal_moves', 'The AI has no legal moves.');
    const { agents } = await this.client.getAgents();
    this.ensureCurrent(game, generation);
    let now = this.nowMs();
    if (await this.checkTimeout(game, now)) throw new SearchCancelledError();
    this.ensureCurrent(game, generation);
    const preset = resolveDifficultyPreset(game.difficulty, boardType, agents);
    const opening = board.turnNumber === 0 && board.sideToMove === 'black';
    let move: LegalMoveDto = legalMoves[0];
    let decisionSource: AiSearchMeta['decisionSource'] = 'opening_random';
    let search: WasmSearchOutput | undefined;

    if (opening) {
      move = legalMoves[Math.floor(this.random() * legalMoves.length)] ?? move;
    } else {
      const turnLimit = this.turnLimit(game);
      const timeBudgetMs = Number.isFinite(turnLimit)
        ? Math.max(0, Math.floor((turnLimit - this.elapsedSeconds(game, now)) * 1000 - 150))
        : SEARCH_CAP_MS[game.difficulty];
      const remainingGameMoves = rules.moveLimit === null ? null : rules.moveLimit - board.turnNumber;
      search = await this.client.search({
        cells: game.cells, blackScore: board.blackCaptured, whiteScore: board.whiteCaptured,
        player: playerToWasm(board.sideToMove), weights: preset.weights,
        depth: Math.min(preset.depth, remainingGameMoves ?? Infinity), maxQuiescenceDepth: preset.maxQuiescenceDepth,
        tieBreak: preset.tieBreak, timeBudgetMs, remainingGameMoves,
        avoidMove: game.previousMoves.get(getPositionKey(game.cells, board.sideToMove)),
      });
      this.ensureCurrent(game, generation);
      now = this.nowMs();
      if (await this.checkTimeout(game, now)) throw new SearchCancelledError();
      this.ensureCurrent(game, generation);

      const matched = search.move && matchMove(legalMoves, search.move);
      if (matched) move = matched;
      decisionSource = !matched || search.completedDepth === 0 ? 'fallback' : search.timedOut ? 'timeout_partial' : 'search';
    }

    const snapshot = await this.applyMove(game, move, now, generation);
    return {
      snapshot, move,
      meta: {
        presetId: preset.presetId, decisionSource, score: search?.score ?? 0, nodes: search?.nodes ?? 0,
        completedDepth: search?.completedDepth ?? 0, timedOut: search?.timedOut ?? false, elapsedMs: search?.elapsedMs ?? 0,
      },
    };
  }
}
