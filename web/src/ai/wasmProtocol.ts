import { ALL_CELLS, DIRECTION_DELTAS, stepNotation } from '../board/hexMath';
import type { AiDifficulty, BoardDto, BoardType, HexDirection, PlayerColor } from '../types/game';

export interface RawWasmMove {
  count: number;
  dirIdx: number;
  isInline: boolean;
  marbles: number[];
}

export interface SumitoAgentPreset {
  id: string;
  label: string;
  owner: string;
  default_depth: number;
  max_quiescence_depth: number;
  tie_break: string;
  weights: number[];
}

export interface AgentsManifest {
  agents: SumitoAgentPreset[];
  default_black_ai_id: string;
  default_white_ai_id: string;
}

export interface ResolvedAiPreset {
  difficulty: AiDifficulty;
  label: string;
  presetId: string;
  depth: number;
  maxQuiescenceDepth: number;
  tieBreak: string;
  weights: number[];
}

export const CELL_COUNT = 61;
export const FEATURE_COUNT = 9;
export const MAX_MOVES = 256;
export const MOVE_SIZE = 6;
export const SEARCH_RESULT_SIZE = 40;
export const ROOT_CANDIDATE_SIZE = 24;
export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;

export const DIRECTION_NAMES: readonly HexDirection[] = ['E', 'W', 'NW', 'SE', 'NE', 'SW'];
export const DIRECTION_TO_IDX = Object.fromEntries(
  DIRECTION_NAMES.map((direction, index) => [direction, index]),
) as Record<HexDirection, number>;

export const INDEX_TO_NOTATION: readonly string[] = ALL_CELLS.map(cell => cell.notation);
export const NOTATION_TO_INDEX: Readonly<Record<string, number>> = Object.assign(
  Object.create(null),
  Object.fromEntries(INDEX_TO_NOTATION.map((notation, index) => [notation, index])),
);

const ABI_CELL_ORDER = [
  'a1 a2 a3 a4 a5', 'b1 b2 b3 b4 b5 b6', 'c1 c2 c3 c4 c5 c6 c7',
  'd1 d2 d3 d4 d5 d6 d7 d8', 'e1 e2 e3 e4 e5 e6 e7 e8 e9', 'f2 f3 f4 f5 f6 f7 f8 f9',
  'g3 g4 g5 g6 g7 g8 g9', 'h4 h5 h6 h7 h8 h9', 'i5 i6 i7 i8 i9',
].join(' ');

if (INDEX_TO_NOTATION.length !== CELL_COUNT || INDEX_TO_NOTATION.join(' ') !== ABI_CELL_ORDER) {
  throw new Error('Board cell order does not match the Sumito-Q WASM ABI.');
}

const OPENINGS: Record<BoardType, Record<PlayerColor, string>> = {
  standard: {
    black: 'a1 a2 a3 a4 a5 b1 b2 b3 b4 b5 b6 c3 c4 c5',
    white: 'g5 g6 g7 h4 h5 h6 h7 h8 h9 i5 i6 i7 i8 i9',
  },
  belgian_daisy: {
    black: 'a1 a2 b1 b2 b3 c2 c3 g7 g8 h7 h8 h9 i8 i9',
    white: 'a4 a5 b4 b5 b6 c5 c6 g4 g5 h4 h5 h6 i5 i6',
  },
  german_daisy: {
    black: 'b1 b2 c1 c2 c3 d2 d3 f7 f8 g7 g8 g9 h8 h9',
    white: 'b5 b6 c5 c6 c7 d6 d7 f3 f4 g3 g4 g5 h4 h5',
  },
};

export function playerToWasm(color: PlayerColor): 1 | 2 {
  return color === 'black' ? BLACK : WHITE;
}

export function wasmToPlayer(value: number): PlayerColor {
  if (value === BLACK) return 'black';
  if (value === WHITE) return 'white';
  throw new RangeError(`Unknown WASM player: ${value}`);
}

export function boardMarblesToCells(marbles: Record<string, PlayerColor>): Uint8Array {
  const cells = new Uint8Array(CELL_COUNT);
  for (const [notation, color] of Object.entries(marbles)) {
    const index = NOTATION_TO_INDEX[notation];
    if (index === undefined) throw new RangeError(`Unknown board cell: ${notation}`);
    cells[index] = playerToWasm(color);
  }
  return cells;
}

export function cellsToBoardMarbles(cells: ArrayLike<number>): Record<string, PlayerColor> {
  if (cells.length !== CELL_COUNT) throw new RangeError(`Expected ${CELL_COUNT} board cells.`);
  const marbles: Record<string, PlayerColor> = {};
  INDEX_TO_NOTATION.forEach((notation, index) => {
    if (cells[index] !== EMPTY) marbles[notation] = wasmToPlayer(cells[index]);
  });
  return marbles;
}

export function getOpeningCells(boardType: BoardType): Uint8Array {
  const cells = new Uint8Array(CELL_COUNT);
  const opening = OPENINGS[boardType];
  for (const notation of opening.black.split(' ')) cells[NOTATION_TO_INDEX[notation]] = BLACK;
  for (const notation of opening.white.split(' ')) cells[NOTATION_TO_INDEX[notation]] = WHITE;
  return cells;
}

export function getOpeningBoardDto(boardType: BoardType): BoardDto {
  return {
    marbles: cellsToBoardMarbles(getOpeningCells(boardType)),
    sideToMove: 'black',
    blackCaptured: 0,
    whiteCaptured: 0,
    turnNumber: 0,
  };
}

export function getPositionKey(cells: ArrayLike<number>, sideToMove: PlayerColor): string {
  return `${sideToMove}:${Array.from(cells).join('')}`;
}

export function orderInlineMarbles(marblesIdx: readonly number[], dirIdx: number): number[] {
  const { dq, dr } = DIRECTION_DELTAS[DIRECTION_NAMES[dirIdx]];
  const project = ({ q, r }: (typeof ALL_CELLS)[number]) => q * dq + r * dr;
  return [...marblesIdx].sort((a, b) => project(ALL_CELLS[a]) - project(ALL_CELLS[b]));
}

export function formatSumitoMoveNotation(
  marblesIdx: readonly number[], dirIdx: number, isInline: boolean, pushed = false,
): string {
  const direction = DIRECTION_NAMES[dirIdx];
  const ordered = isInline ? orderInlineMarbles(marblesIdx, dirIdx) : [...marblesIdx].sort((a, b) => a - b);
  const first = INDEX_TO_NOTATION[ordered[0]];
  const last = INDEX_TO_NOTATION[ordered[ordered.length - 1]];
  if (!isInline) return `${ordered.length}:${first}-${last}>${direction}`;

  const target = stepNotation(last, direction);
  if (target === null) throw new RangeError('WASM move sends a moving marble off the board.');
  return `${ordered.length}:${first}${target}${pushed ? '*' : ''}`;
}

export function selectThreadConfig(
  crossOriginIsolated: boolean, hasSharedArrayBuffer: boolean, hardwareConcurrency: number,
): { canUseThreads: boolean; maxThreads: number } {
  return {
    canUseThreads: crossOriginIsolated && hasSharedArrayBuffer && hardwareConcurrency > 1,
    maxThreads: Math.max(1, Math.min(4, Math.floor(hardwareConcurrency) - 1)),
  };
}

const MASTER_PRESETS: Record<BoardType, string> = {
  standard: 'tournament-standard',
  belgian_daisy: 'tournament-belgian-1',
  german_daisy: 'tournament-german-1',
};

const DIFFICULTY_TIERS = {
  easy: { presetId: 'default', depth: 2, maxQuiescenceDepth: 0 },
  medium: { presetId: 'jonah', depth: 3, maxQuiescenceDepth: 0 },
  hard: { presetId: 'kyle', depth: 4, maxQuiescenceDepth: 3 },
  master: { presetId: MASTER_PRESETS, depth: 5, maxQuiescenceDepth: 6 },
};

export function resolveDifficultyPreset(
  difficulty: AiDifficulty, boardType: BoardType, agents: readonly SumitoAgentPreset[],
): ResolvedAiPreset {
  const { presetId, depth, maxQuiescenceDepth } = DIFFICULTY_TIERS[difficulty];
  const preferredId = typeof presetId === 'string' ? presetId : presetId[boardType];
  const agent = agents.find(item => item.id === preferredId) ??
    agents.find(item => item.id === 'default') ?? agents[0];
  if (!agent) throw new Error('The Sumito-Q manifest contains no agent presets.');

  return {
    difficulty, label: agent.label, presetId: agent.id, depth, maxQuiescenceDepth,
    tieBreak: agent.tie_break, weights: [...agent.weights],
  };
}
