import type { HexDirection, LegalMoveDto, MoveKind } from '../types/game';

export interface DestinationCell {
  coord: string;
  moves: LegalMoveDto[];
  primaryMove: LegalMoveDto;
  isAmbiguous: boolean;
  kind: MoveKind;
  direction: HexDirection;
}

export type DestinationOption = DestinationCell;

export interface DirectionAnchor {
  coord: string;
  move: LegalMoveDto;
}

export function sameMarbleSet(a: readonly string[], b: readonly string[]): boolean {
  const aSet = new Set(a);
  const bSet = new Set(b);
  return aSet.size === bSet.size && [...aSet].every((coord) => bSet.has(coord));
}

function containsSelection(move: LegalMoveDto, selected: readonly string[]): boolean {
  return selected.every((coord) => move.marbles.includes(coord));
}

export function getSelectableMarbles(
  legalMoves: readonly LegalMoveDto[],
  selected: readonly string[],
): Set<string> {
  const selectable = new Set<string>();
  for (const move of legalMoves) {
    if (containsSelection(move, selected)) {
      for (const coord of move.marbles) {
        if (!selected.includes(coord)) {
          selectable.add(coord);
        }
      }
    }
  }
  return selectable;
}

export function toggleMarbleSelection(
  legalMoves: readonly LegalMoveDto[],
  selected: readonly string[],
  clickedCoord: string,
): string[] {
  if (selected.includes(clickedCoord)) {
    const remaining = selected.filter((coord) => coord !== clickedCoord);
    return legalMoves.some((move) => containsSelection(move, remaining)) ? remaining : [];
  }

  if (getSelectableMarbles(legalMoves, selected).has(clickedCoord)) {
    return [...selected, clickedCoord];
  }

  if (legalMoves.some((move) => move.marbles.includes(clickedCoord))) {
    return [clickedCoord];
  }

  return [...selected];
}

export function getMovesForSelection(
  legalMoves: readonly LegalMoveDto[],
  selected: readonly string[],
): LegalMoveDto[] {
  return legalMoves.filter((move) => sameMarbleSet(move.marbles, selected));
}

function getClickableTargets(move: LegalMoveDto): readonly string[] {
  return move.kind === 'broadside' ? move.targets : move.targets.slice(-1);
}

export function getDestinationOptions(
  movesForSelection: readonly LegalMoveDto[],
): DestinationOption[] {
  const movesByCoord = new Map<string, LegalMoveDto[]>();

  for (const move of movesForSelection) {
    for (const coord of getClickableTargets(move)) {
      const moves = movesByCoord.get(coord);
      if (moves) {
        moves.push(move);
      } else {
        movesByCoord.set(coord, [move]);
      }
    }
  }

  return Array.from(movesByCoord, ([coord, moves]) => {
    const leadingMoves = moves.filter((move) => move.kind !== 'broadside');
    const primaryMove = leadingMoves.length === 1 ? leadingMoves[0] : moves[0];

    return {
      coord,
      moves,
      primaryMove,
      isAmbiguous: moves.length > 1 && leadingMoves.length !== 1,
      kind: primaryMove.kind,
      direction: primaryMove.direction,
    };
  });
}

export function getDirectionAnchors(
  movesForSelection: readonly LegalMoveDto[],
): DirectionAnchor[] {
  const destinations = getDestinationOptions(movesForSelection);
  const anchors: DirectionAnchor[] = [];

  for (const move of movesForSelection) {
    // Overlapping broadside lines each have an outer target that resolves to their own move.
    const destination = destinations.find((cell) => !cell.isAmbiguous && cell.primaryMove === move);
    if (destination) {
      anchors.push({ coord: destination.coord, move });
    }
  }

  return anchors;
}

export function resolveClickOnCell(
  movesForSelection: readonly LegalMoveDto[],
  clickedCoord: string,
): LegalMoveDto | null {
  const destination = getDestinationOptions(movesForSelection).find(
    (cell) => cell.coord === clickedCoord,
  );
  return destination && !destination.isAmbiguous ? destination.primaryMove : null;
}
