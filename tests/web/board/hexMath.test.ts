import {
  ALL_CELLS,
  CELL_BY_NOTATION,
  axialToSvg,
  cellToSvg,
  directionToAngleDeg,
  getOuterHexPoints,
  stepNotation,
} from '../../../web/src/board/hexMath';
import type { HexDirection } from '../../../web/src/types/game';

describe('board cells', () => {
  it('contains all 61 cells in notation order', () => {
    const names = ALL_CELLS.map((cell) => cell.notation);

    expect(names).toHaveLength(61);
    expect(new Set(names).size).toBe(61);
    expect(names).toEqual([...names].sort());
    expect(names[0]).toBe('a1');
    expect(names.at(-1)).toBe('i9');
    expect(Object.keys(CELL_BY_NOTATION)).toEqual(names);
  });

  it.each([
    ['a1', -4, 4],
    ['e5', 0, 0],
    ['i9', 4, -4],
    ['h7', 2, -3],
  ] as const)('round-trips %s through axial coordinates and SVG projection', (notation, q, r) => {
    expect(CELL_BY_NOTATION[notation]).toEqual({ notation, q, r });
    expect(ALL_CELLS.find((cell) => cell.q === q && cell.r === r)?.notation).toBe(notation);
    expect(cellToSvg(notation, 10)).toEqual(axialToSvg(q, r, 10));
    expect(cellToSvg(notation, 10, true)).toEqual(axialToSvg(q, r, 10, true));
  });

  it.each([
    ['e5', 'E', 'e6'],
    ['e5', 'W', 'e4'],
    ['e5', 'NE', 'f6'],
    ['e5', 'NW', 'f5'],
    ['e5', 'SE', 'd5'],
    ['e5', 'SW', 'd4'],
    ['h7', 'SE', 'g7'],
  ] as const)('steps from %s in direction %s to %s', (from, direction, to) => {
    expect(stepNotation(from, direction)).toBe(to);
  });

  it.each([
    ['a1', 'SW'],
    ['e1', 'W'],
    ['e9', 'E'],
    ['i9', 'NW'],
    ['a5', 'SE'],
    ['a9', 'E'],
  ] as const)('returns null when stepping from %s in direction %s leaves the board', (from, direction) => {
    expect(stepNotation(from, direction)).toBeNull();
  });

  it('throws when asked to project an unknown cell', () => {
    expect(() => cellToSvg('a9', 10)).toThrow(RangeError);
  });
});

describe('SVG geometry', () => {
  it('projects axial steps with uniform spacing and rotates the board 180 degrees', () => {
    const point = axialToSvg(2, -3, 20);

    expect(point.x).toBe(10);
    expect(point.y).toBeCloseTo(-30 * Math.sqrt(3));
    expect(axialToSvg(2, -3, 20, true)).toEqual({ x: -point.x, y: -point.y });
    expect(axialToSvg(0, 0, 20)).toEqual({ x: 0, y: 0 });
  });

  it.each([
    ['E', 0],
    ['W', 180],
    ['NE', -60],
    ['NW', -120],
    ['SE', 60],
    ['SW', 120],
  ] satisfies [HexDirection, number][])('rotates the %s arrow with the board', (direction, angle) => {
    expect(directionToAngleDeg(direction)).toBe(angle);
    const flipped = directionToAngleDeg(direction, true);
    expect((flipped - angle + 360) % 360).toBe(180);
  });

  it('returns six evenly spaced flat-top vertices in clockwise order', () => {
    const radius = 40;
    const height = (Math.sqrt(3) / 2) * radius;
    const points = getOuterHexPoints(radius);

    expect(points).toEqual([
      { x: 40, y: 0 },
      { x: 20, y: height },
      { x: -20, y: height },
      { x: -40, y: 0 },
      { x: -20, y: -height },
      { x: 20, y: -height },
    ]);

    for (const [index, point] of points.entries()) {
      const next = points[(index + 1) % points.length];
      expect(Math.hypot(point.x, point.y)).toBeCloseTo(radius);
      expect(Math.hypot(next.x - point.x, next.y - point.y)).toBeCloseTo(radius);
    }
  });
});
