import { stepNotation } from '../board/hexMath';
import type { LegalMoveDto } from '../types/game';
import {
  BLACK, CELL_COUNT, DIRECTION_NAMES, EMPTY, FEATURE_COUNT, INDEX_TO_NOTATION,
  MAX_MOVES, MOVE_SIZE, NOTATION_TO_INDEX, ROOT_CANDIDATE_SIZE, SEARCH_RESULT_SIZE, WHITE,
  formatSumitoMoveNotation, orderInlineMarbles, type RawWasmMove,
} from './wasmProtocol';

export interface SumitoWasmModule {
  HEAPU8: Uint8Array;
  HEAP32: Int32Array;
  HEAPF64: Float64Array;
  _malloc(bytes: number): number;
  _free(ptr: number): void;
  _wasm_init(): void;
  _wasm_is_threaded(): number;
  _wasm_set_max_threads?(maxThreads: number): void;
  _wasm_search_result_size(): number;
  _wasm_root_candidate_size(): number;
  _wasm_generate_legal_moves(cells: number, player: number, moves: number): number;
  _wasm_apply_move(
    cells: number, scores: number, player: number, marbles: number, count: number, dirIdx: number,
    pushed: number, pushedCount: number, pushoff: number,
  ): number;
  _wasm_search_weighted(
    cells: number, blackScore: number, whiteScore: number, player: number, weights: number,
    depth: number, maxQuiescenceDepth: number, hasDeadline: number, timeBudgetMs: number,
    hasRemainingGameMoves: number, remainingGameMoves: number, tieBreakLexicographic: number,
    avoid: number, rootCandidateLimit: number, checkImmediateWin: number, forceSerial: number,
    result: number, candidates: number,
  ): number;
}

export interface WasmMoveOutput {
  legal: boolean;
  cells: Uint8Array;
  scores: [number, number];
  pushedIdx: number[];
  pushoff: boolean;
}

export interface WasmSearchParams {
  cells: Uint8Array;
  blackScore: number;
  whiteScore: number;
  player: 1 | 2;
  weights: readonly number[];
  depth: number;
  maxQuiescenceDepth: number;
  timeBudgetMs?: number | null;
  remainingGameMoves?: number | null;
  tieBreak?: string;
  avoidMove?: RawWasmMove | null;
  rootCandidateLimit?: number;
  checkImmediateWin?: boolean;
  forceSerial?: boolean;
}

export interface WasmSearchOutput {
  move: RawWasmMove | null;
  score: number;
  nodes: number;
  completedDepth: number;
  timedOut: boolean;
  avoidanceApplied: boolean;
  elapsedMs: number;
  rootCandidates: { move: RawWasmMove; score: number; depth: number }[];
}

export function initWasmModule(mod: SumitoWasmModule, expectThreaded: boolean, maxThreads = 1): void {
  mod._wasm_init();
  if (mod._wasm_is_threaded() !== Number(expectThreaded)) {
    throw new Error('Unexpected Sumito-Q WASM threading mode.');
  }
  if (mod._wasm_search_result_size() !== SEARCH_RESULT_SIZE ||
      mod._wasm_root_candidate_size() !== ROOT_CANDIDATE_SIZE) {
    throw new Error('Unexpected Sumito-Q WASM search result layout.');
  }
  if (typeof mod._wasm_set_max_threads === 'function') mod._wasm_set_max_threads(maxThreads);
}

function withBuffers<T>(mod: SumitoWasmModule, sizes: readonly number[], use: (ptrs: number[]) => T): T {
  const pointers: number[] = [];
  try {
    for (const size of sizes) {
      const ptr = size === 0 ? 0 : mod._malloc(size);
      if (size !== 0 && ptr === 0) throw new Error('Sumito-Q WASM allocation failed.');
      pointers.push(ptr);
    }
    return use(pointers);
  } finally {
    for (const ptr of pointers) if (ptr !== 0) mod._free(ptr);
  }
}

function writeCells(mod: SumitoWasmModule, ptr: number, cells: Uint8Array): void {
  if (cells.length !== CELL_COUNT || cells.some(cell => cell !== EMPTY && cell !== BLACK && cell !== WHITE)) {
    throw new RangeError('Expected 61 board cells with values from 0 to 2.');
  }
  mod.HEAPU8.set(cells, ptr);
}

function validMoveInput(marbles: readonly number[], dirIdx: number): boolean {
  return marbles.length >= 1 && marbles.length <= 3 &&
    marbles.every(index => Number.isInteger(index) && index >= 0 && index < CELL_COUNT) &&
    Number.isInteger(dirIdx) && dirIdx >= 0 && dirIdx < DIRECTION_NAMES.length;
}

function readMove(view: DataView, offset: number): RawWasmMove | null {
  const count = view.getUint8(offset);
  if (count === 0) return null;
  if (count > 3) throw new Error('Invalid marble count in Sumito-Q WASM move.');
  const dirIdx = view.getUint8(offset + 1);
  const isInline = Boolean(view.getUint8(offset + 2));
  const marbles = Array.from({ length: count }, (_, index) => view.getUint8(offset + 3 + index));
  if (!validMoveInput(marbles, dirIdx)) throw new Error('Invalid Sumito-Q WASM move.');
  return { count, dirIdx, isInline, marbles };
}

export function applyWasmMove(
  mod: SumitoWasmModule, cells: Uint8Array, scores: [number, number], player: 1 | 2,
  marblesIdx: readonly number[], dirIdx: number,
): WasmMoveOutput {
  if (!validMoveInput(marblesIdx, dirIdx)) {
    return { legal: false, cells: cells.slice(), scores: [...scores], pushedIdx: [], pushoff: false };
  }

  return withBuffers(mod, [CELL_COUNT, 8, 3, 2, 4, 4],
    ([cellsPtr, scoresPtr, marblesPtr, pushedPtr, pushedCountPtr, pushoffPtr]) => {
      writeCells(mod, cellsPtr, cells);
      mod.HEAP32.set(scores, scoresPtr / 4);
      mod.HEAPU8.set(marblesIdx, marblesPtr);
      const legal = mod._wasm_apply_move(
        cellsPtr, scoresPtr, player, marblesPtr, marblesIdx.length, dirIdx, pushedPtr, pushedCountPtr, pushoffPtr,
      ) === 1;
      const heap8 = mod.HEAPU8;
      const heap32 = mod.HEAP32;
      const pushedCount = legal ? heap32[pushedCountPtr / 4] : 0;
      if (pushedCount < 0 || pushedCount > 2) throw new Error('Invalid Sumito-Q WASM push count.');
      return {
        legal,
        cells: heap8.slice(cellsPtr, cellsPtr + CELL_COUNT),
        scores: [heap32[scoresPtr / 4], heap32[scoresPtr / 4 + 1]],
        pushedIdx: Array.from(heap8.subarray(pushedPtr, pushedPtr + pushedCount)),
        pushoff: legal && Boolean(heap32[pushoffPtr / 4]),
      };
    });
}

export function generateEnrichedLegalMoves(
  mod: SumitoWasmModule, cells: Uint8Array, scores: [number, number], player: 1 | 2,
): LegalMoveDto[] {
  const rawMoves = withBuffers(mod, [CELL_COUNT, MAX_MOVES * MOVE_SIZE], ([cellsPtr, movesPtr]) => {
    writeCells(mod, cellsPtr, cells);
    const count = mod._wasm_generate_legal_moves(cellsPtr, player, movesPtr);
    if (count < 0 || count > MAX_MOVES) throw new Error('Sumito-Q WASM legal move generation failed.');
    const view = new DataView(mod.HEAPU8.buffer, movesPtr, count * MOVE_SIZE);
    return Array.from({ length: count }, (_, index) => {
      const move = readMove(view, index * MOVE_SIZE);
      if (move === null) throw new Error('Sumito-Q WASM generated an empty move.');
      return move;
    });
  });

  const opponent = player === BLACK ? WHITE : BLACK;
  return rawMoves.map((raw): LegalMoveDto => {
    const direction = DIRECTION_NAMES[raw.dirIdx];
    const ordered = raw.isInline ? orderInlineMarbles(raw.marbles, raw.dirIdx) : raw.marbles.sort((a, b) => a - b);
    const marbles = ordered.map(index => INDEX_TO_NOTATION[index]);
    const targets = marbles.map(notation => {
      const target = stepNotation(notation, direction);
      if (target === null) throw new Error('Sumito-Q WASM generated an off-board target.');
      return target;
    });
    let kind: LegalMoveDto['kind'] = raw.isInline ? 'inline' : 'broadside';
    let pushedMarbles: string[] = [];
    let ejectedMarble: string | null = null;
    if (raw.isInline && cells[NOTATION_TO_INDEX[targets[targets.length - 1]]] === opponent) {
      const result = applyWasmMove(mod, cells, scores, player, ordered, raw.dirIdx);
      if (!result.legal) throw new Error('Sumito-Q WASM could not apply a generated push.');
      kind = result.pushoff ? 'ejection' : 'sumito';
      pushedMarbles = result.pushedIdx.map(index => INDEX_TO_NOTATION[index]);
      ejectedMarble = result.pushoff ? pushedMarbles[pushedMarbles.length - 1] ?? null : null;
    }
    return {
      notation: formatSumitoMoveNotation(ordered, raw.dirIdx, raw.isInline, pushedMarbles.length > 0),
      marbles, direction, targets, kind, pushedMarbles, ejectedMarble,
    };
  }).sort((a, b) => (a.notation > b.notation ? 1 : a.notation < b.notation ? -1 : 0));
}

export function searchWasmMove(mod: SumitoWasmModule, params: WasmSearchParams): WasmSearchOutput {
  const { avoidMove, remainingGameMoves, timeBudgetMs, weights } = params;
  if (weights.length !== FEATURE_COUNT || !weights.every(Number.isFinite)) {
    throw new RangeError('Expected nine finite Sumito-Q evaluation weights.');
  }
  if (avoidMove && (avoidMove.count !== avoidMove.marbles.length || !validMoveInput(avoidMove.marbles, avoidMove.dirIdx))) {
    throw new RangeError('Invalid Sumito-Q move to avoid.');
  }
  const limit = Math.min(MAX_MOVES, Math.max(0, Math.floor(params.rootCandidateLimit ?? 0)));
  return withBuffers(mod, [CELL_COUNT, FEATURE_COUNT * 8, avoidMove ? MOVE_SIZE : 0,
    SEARCH_RESULT_SIZE, limit * ROOT_CANDIDATE_SIZE], ([cellsPtr, weightsPtr, avoidPtr, resultPtr, candidatesPtr]) => {
    writeCells(mod, cellsPtr, params.cells);
    mod.HEAPF64.set(weights, weightsPtr / 8);
    if (avoidMove) {
      const { count, dirIdx, isInline, marbles } = avoidMove;
      mod.HEAPU8.set([count, dirIdx, Number(isInline), marbles[0], marbles[1] ?? 255, marbles[2] ?? 255], avoidPtr);
    }

    const start = performance.now();
    const status = mod._wasm_search_weighted(
      cellsPtr, params.blackScore, params.whiteScore, params.player, weightsPtr,
      params.depth, params.maxQuiescenceDepth,
      Number(timeBudgetMs != null), Math.min(timeBudgetMs ?? 0, 0x7fffffff),
      Number(remainingGameMoves != null), Math.min(remainingGameMoves ?? 0, 0x7fffffff),
      Number(params.tieBreak === 'lexicographic'), avoidPtr, limit,
      Number(params.checkImmediateWin ?? true), Number(params.forceSerial ?? false), resultPtr, candidatesPtr,
    );
    const elapsedMs = performance.now() - start;
    if (status !== 0) throw new Error('Sumito-Q WASM search failed.');

    const heap = mod.HEAPU8;
    const result = new DataView(heap.buffer, resultPtr, SEARCH_RESULT_SIZE);
    const count = result.getInt32(28, true);
    if (count < 0 || count > limit) throw new Error('Invalid Sumito-Q WASM root candidate count.');
    const rootCandidates = Array.from({ length: count }, (_, index) => {
      const view = new DataView(heap.buffer, candidatesPtr + index * ROOT_CANDIDATE_SIZE, ROOT_CANDIDATE_SIZE);
      const move = readMove(view, 12);
      if (move === null) throw new Error('Empty Sumito-Q WASM root candidate.');
      return { move, score: view.getFloat64(0, true), depth: view.getInt32(8, true) };
    });
    return {
      move: readMove(result, 32), score: result.getFloat64(0, true), nodes: result.getFloat64(8, true),
      completedDepth: result.getInt32(16, true), timedOut: Boolean(result.getInt32(20, true)),
      avoidanceApplied: Boolean(result.getInt32(24, true)), elapsedMs, rootCandidates,
    };
  });
}
