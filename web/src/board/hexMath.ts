import type { HexDirection } from '../types/game';

export interface HexCell {
  notation: string;
  q: number;
  r: number;
}

interface SvgPoint {
  x: number;
  y: number;
}

const BOARD_RADIUS = 4;
const CENTER_ROW = 'e'.charCodeAt(0);

function toNotation(q: number, r: number): string {
  return String.fromCharCode(CENTER_ROW - r) + (q + 5);
}

function createCells(): HexCell[] {
  const cells: HexCell[] = [];

  for (let r = BOARD_RADIUS; r >= -BOARD_RADIUS; r--) {
    for (let q = -BOARD_RADIUS; q <= BOARD_RADIUS; q++) {
      if (Math.abs(q + r) <= BOARD_RADIUS) {
        cells.push({ notation: toNotation(q, r), q, r });
      }
    }
  }

  return cells;
}

export const ALL_CELLS: readonly HexCell[] = createCells();
export const CELL_BY_NOTATION: Record<string, HexCell> = Object.create(null);

for (const cell of ALL_CELLS) {
  CELL_BY_NOTATION[cell.notation] = cell;
}

export const DIRECTION_DELTAS: Record<HexDirection, { dq: number; dr: number }> = {
  E: { dq: 1, dr: 0 },
  W: { dq: -1, dr: 0 },
  NE: { dq: 1, dr: -1 },
  NW: { dq: 0, dr: -1 },
  SE: { dq: 0, dr: 1 },
  SW: { dq: -1, dr: 1 },
};

export function axialToSvg(q: number, r: number, spacing: number, flipped = false): SvgPoint {
  const x = spacing * (q + r / 2);
  const y = spacing * (Math.sqrt(3) / 2) * r;

  return flipped ? { x: -x, y: -y } : { x, y };
}

export function cellToSvg(notation: string, spacing: number, flipped = false): SvgPoint {
  const cell = CELL_BY_NOTATION[notation];
  if (!cell) {
    throw new RangeError(`Unknown board cell: ${notation}`);
  }

  return axialToSvg(cell.q, cell.r, spacing, flipped);
}

export function directionToAngleDeg(direction: HexDirection, flipped = false): number {
  const { dq, dr } = DIRECTION_DELTAS[direction];
  const { x, y } = axialToSvg(dq, dr, 1, flipped);
  const angle = Math.round((Math.atan2(y, x) * 180) / Math.PI);

  return angle || 0;
}

export function getOuterHexPoints(radius: number): SvgPoint[] {
  const halfWidth = radius / 2;
  const halfHeight = (Math.sqrt(3) / 2) * radius;

  return [
    { x: radius, y: 0 },
    { x: halfWidth, y: halfHeight },
    { x: -halfWidth, y: halfHeight },
    { x: -radius, y: 0 },
    { x: -halfWidth, y: -halfHeight },
    { x: halfWidth, y: -halfHeight },
  ];
}

export function stepNotation(notation: string, direction: HexDirection): string | null {
  const cell = CELL_BY_NOTATION[notation];
  if (!cell) {
    return null;
  }

  const { dq, dr } = DIRECTION_DELTAS[direction];
  const neighbor = CELL_BY_NOTATION[toNotation(cell.q + dq, cell.r + dr)];
  return neighbor?.notation ?? null;
}
