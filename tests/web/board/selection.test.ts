import {
  getDestinationOptions,
  getDirectionAnchors,
  getMovesForSelection,
  getSelectableMarbles,
  resolveClickOnCell,
  sameMarbleSet,
  toggleMarbleSelection,
} from '../../../web/src/board/selection';
import type { LegalMoveDto } from '../../../web/src/types/game';

function legalMove(
  move: Omit<LegalMoveDto, 'pushedMarbles' | 'ejectedMarble'> &
    Partial<Pick<LegalMoveDto, 'pushedMarbles' | 'ejectedMarble'>>,
): LegalMoveDto {
  return { pushedMarbles: [], ejectedMarble: null, ...move };
}

const single = legalMove({
  notation: '1:c3d3', marbles: ['c3'], direction: 'NW', targets: ['d3'], kind: 'inline',
});
const pairInline = legalMove({
  notation: '2:c4c2', marbles: ['c4', 'c3'], direction: 'W', targets: ['c3', 'c2'], kind: 'inline',
});
const pairNorthWest = legalMove({
  notation: '2:c3-c4>NW', marbles: ['c3', 'c4'], direction: 'NW',
  targets: ['d3', 'd4'], kind: 'broadside',
});
const pairNorthEast = legalMove({
  notation: '2:c3-c4>NE', marbles: ['c3', 'c4'], direction: 'NE',
  targets: ['d4', 'd5'], kind: 'broadside',
});
const tripleInline = legalMove({
  notation: '3:c5c2', marbles: ['c5', 'c4', 'c3'], direction: 'W',
  targets: ['c4', 'c3', 'c2'], kind: 'inline',
});
const tripleSumito = legalMove({
  notation: '3:c3c6*', marbles: ['c3', 'c4', 'c5'], direction: 'E',
  targets: ['c4', 'c5', 'c6'], kind: 'sumito', pushedMarbles: ['c6'],
});
const tripleEjection = legalMove({
  notation: '3:e5e8*', marbles: ['e5', 'e6', 'e7'], direction: 'E',
  targets: ['e6', 'e7', 'e8'], kind: 'ejection', pushedMarbles: ['e8', 'e9'], ejectedMarble: 'e9',
});
const tripleNorthWest = legalMove({
  notation: '3:c3-c5>NW', marbles: ['c3', 'c4', 'c5'], direction: 'NW',
  targets: ['d3', 'd4', 'd5'], kind: 'broadside',
});
const tripleNorthEast = legalMove({
  notation: '3:c3-c5>NE', marbles: ['c3', 'c4', 'c5'], direction: 'NE',
  targets: ['d4', 'd5', 'd6'], kind: 'broadside',
});
const tripleSouthWest = legalMove({
  notation: '3:c3-c5>SW', marbles: ['c3', 'c4', 'c5'], direction: 'SW',
  targets: ['b2', 'b3', 'b4'], kind: 'broadside',
});
const tripleSouthEast = legalMove({
  notation: '3:c3-c5>SE', marbles: ['c3', 'c4', 'c5'], direction: 'SE',
  targets: ['b3', 'b4', 'b5'], kind: 'broadside',
});
const otherGroup = legalMove({
  notation: '2:d2-e2>NE', marbles: ['d2', 'e2'], direction: 'NE',
  targets: ['e3', 'f3'], kind: 'broadside',
});

const pairMoves = [pairInline, pairNorthWest, pairNorthEast];
const tripleMoves = [
  tripleInline, tripleSumito, tripleNorthWest, tripleNorthEast, tripleSouthWest, tripleSouthEast,
];
const legalMoves = [single, ...pairMoves, ...tripleMoves, otherGroup];

describe('marble selection', () => {
  it('compares sets independently of order and duplicates', () => {
    expect(sameMarbleSet(['c4', 'c3'], ['c3', 'c4'])).toBe(true);
    expect(sameMarbleSet(['c3', 'c3'], ['c3'])).toBe(true);
    expect(sameMarbleSet(['c3', 'c4'], ['c3', 'c5'])).toBe(false);
    expect(sameMarbleSet(['c3', 'c4'], ['c3'])).toBe(false);
    expect(sameMarbleSet([], [])).toBe(true);
  });

  it('starts with every marble used by a legal move, including group-only starts', () => {
    expect(getSelectableMarbles(legalMoves, [])).toEqual(new Set(['c3', 'c4', 'c5', 'd2', 'e2']));
  });

  it('extends a selection only through a supplied move containing every selected marble', () => {
    expect(getSelectableMarbles(legalMoves, ['c3'])).toEqual(new Set(['c4', 'c5']));
    expect(getSelectableMarbles(legalMoves, ['c3', 'c4'])).toEqual(new Set(['c5']));
    expect(getSelectableMarbles(legalMoves, ['c3', 'c4', 'c5'])).toEqual(new Set());
    expect(getSelectableMarbles(pairMoves, ['c3'])).toEqual(new Set(['c4']));
    expect(toggleMarbleSelection(legalMoves, ['c3'], 'c6')).toEqual(['c3']);
  });

  it('extends the selection in click order and restarts on a different group', () => {
    const selected = Object.freeze(['c4']);

    expect(toggleMarbleSelection(legalMoves, selected, 'c3')).toEqual(['c4', 'c3']);
    expect(toggleMarbleSelection(legalMoves, selected, 'd2')).toEqual(['d2']);
    expect(toggleMarbleSelection(legalMoves, [], 'd2')).toEqual(['d2']);
    expect(selected).toEqual(['c4']);
  });

  it('keeps a supported subset and clears a split without a supplied superset', () => {
    const selected = ['c3', 'c4', 'c5'];

    expect(toggleMarbleSelection(legalMoves, selected, 'c4')).toEqual(['c3', 'c5']);
    expect(toggleMarbleSelection(pairMoves, selected, 'c4')).toEqual([]);
    expect(toggleMarbleSelection(pairMoves, selected, 'c5')).toEqual(['c3', 'c4']);
    expect(toggleMarbleSelection(legalMoves, ['c3'], 'c3')).toEqual([]);
  });

  it('matches exactly the selected group regardless of click order', () => {
    expect(getMovesForSelection(legalMoves, ['c4', 'c3'])).toEqual(pairMoves);
    expect(getMovesForSelection(legalMoves, ['c3', 'c4'])).toEqual(pairMoves);
    expect(getMovesForSelection(legalMoves, ['c3'])).toEqual([single]);
    expect(getMovesForSelection(legalMoves, ['c3', 'c5'])).toEqual([]);
  });

  it('has no selection or destination options when no moves are legal', () => {
    expect(getSelectableMarbles([], [])).toEqual(new Set());
    expect(toggleMarbleSelection([], [], 'c3')).toEqual([]);
    expect(getMovesForSelection([], ['c3'])).toEqual([]);
    expect(getDestinationOptions([])).toEqual([]);
    expect(getDirectionAnchors([])).toEqual([]);
    expect(resolveClickOnCell([], 'c3')).toBeNull();
  });
});

describe('destinations and direction anchors', () => {
  it.each([
    { move: single, coord: 'd3' },
    { move: pairInline, coord: 'c2' },
    { move: tripleInline, coord: 'c2' },
    { move: tripleSumito, coord: 'c6' },
    { move: tripleEjection, coord: 'e8' },
  ])('maps $move.notation to the leading target $coord', ({ move, coord }) => {
    expect(getDestinationOptions([move])).toEqual([{
      coord, moves: [move], primaryMove: move, isAmbiguous: false,
      kind: move.kind, direction: move.direction,
    }]);
    expect(getDirectionAnchors([move])).toEqual([{ coord, move }]);
    expect(resolveClickOnCell([move], coord)).toBe(move);
    for (const internalTarget of move.targets.slice(0, -1)) {
      expect(resolveClickOnCell([move], internalTarget)).toBeNull();
    }
    if (move.ejectedMarble) {
      expect(resolveClickOnCell([move], move.ejectedMarble)).toBeNull();
    }
  });

  it('maps all broadside targets and flags the shared cell as ambiguous', () => {
    const destinations = getDestinationOptions(pairMoves);

    expect(destinations.map(({ coord }) => coord)).toEqual(['c2', 'd3', 'd4', 'd5']);
    expect(destinations.find(({ coord }) => coord === 'd4')).toEqual({
      coord: 'd4',
      moves: [pairNorthWest, pairNorthEast],
      primaryMove: pairNorthWest,
      isAmbiguous: true,
      kind: 'broadside',
      direction: 'NW',
    });
    expect(resolveClickOnCell(pairMoves, 'd4')).toBeNull();
    expect(resolveClickOnCell(pairMoves, 'c2')).toBe(pairInline);
    expect(resolveClickOnCell(pairMoves, 'd3')).toBe(pairNorthWest);
    expect(resolveClickOnCell(pairMoves, 'd5')).toBe(pairNorthEast);
    expect(getDirectionAnchors(pairMoves)).toEqual([
      { coord: 'c2', move: pairInline },
      { coord: 'd3', move: pairNorthWest },
      { coord: 'd5', move: pairNorthEast },
    ]);
  });

  it('leaves all overlap cells unresolved and anchors every direction for a three-marble group', () => {
    const destinations = getDestinationOptions(tripleMoves);
    const ambiguous = destinations.filter((cell) => cell.isAmbiguous);
    expect(ambiguous.map((cell) => cell.coord)).toEqual(['d4', 'd5', 'b3', 'b4']);
    for (const { coord } of ambiguous) {
      expect(resolveClickOnCell(tripleMoves, coord)).toBeNull();
    }

    const anchors = getDirectionAnchors(tripleMoves);
    expect(anchors.map(({ move }) => move)).toEqual(tripleMoves);
    expect(anchors.map(({ coord }) => coord)).toEqual(['c2', 'c6', 'd3', 'd6', 'b2', 'b5']);
    for (const { move, coord } of anchors) {
      expect(resolveClickOnCell(tripleMoves, coord)).toBe(move);
    }
  });

  it('prefers a unique leading target when destination candidates contain a push and a broadside', () => {
    const broadside = legalMove({
      notation: '3:b3-b5>NW', marbles: ['b3', 'b4', 'b5'], direction: 'NW',
      targets: ['c4', 'c5', 'c6'], kind: 'broadside',
    });
    const candidates = [broadside, tripleSumito];

    expect(resolveClickOnCell(candidates, 'c6')).toBe(tripleSumito);
    expect(getDestinationOptions(candidates).find((cell) => cell.coord === 'c6')).toMatchObject({
      moves: candidates, primaryMove: tripleSumito, isAmbiguous: false,
    });
  });
});
