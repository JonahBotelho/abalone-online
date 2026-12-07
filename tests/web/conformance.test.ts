import openings from '../../shared/conformance/openings.json';
import edgeCases from '../../shared/conformance/edge-cases.json';
import { applyWasmMove, generateEnrichedLegalMoves } from '../../web/src/ai/wasmEngineCore';
import * as protocol from '../../web/src/ai/wasmProtocol';
import { LocalAiSession } from '../../web/src/session/LocalAiSession';
import type { BoardDto, BoardType, GameSnapshotDto, LegalMoveDto, PlayerColor } from '../../web/src/types/game';
import { loadStWasm, stWasmTestClient } from './ai/stWasmTestClient';

type FixturePosition = (typeof edgeCases)[number]['position'];

function fixtureMarbles({ black, white }: Pick<FixturePosition, 'black' | 'white'>): BoardDto['marbles'] {
  return Object.fromEntries([
    ...black.map(notation => [notation, 'black'] as const),
    ...white.map(notation => [notation, 'white'] as const),
  ]);
}

function toBoard(position: FixturePosition): BoardDto {
  const { sideToMove, blackCaptured, whiteCaptured, turnNumber } = position;
  return {
    marbles: fixtureMarbles(position), sideToMove: sideToMove === 'Black' ? 'black' : 'white',
    blackCaptured, whiteCaptured, turnNumber,
  };
}

function marblesOf(marbles: BoardDto['marbles'], player: PlayerColor): string[] {
  return Object.keys(marbles).filter(notation => marbles[notation] === player).sort();
}

function toToken(value: string): string {
  return value.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
}

describe('Sumito-Q ST WASM conformance', () => {
  it.each(openings)('matches the $id opening and every legal move', async fixture => {
    const mod = await loadStWasm();
    const boardType = fixture.id as BoardType;
    const cells = protocol.getOpeningCells(boardType);
    const board = protocol.getOpeningBoardDto(boardType);
    expect(protocol.cellsToBoardMarbles(cells)).toEqual(fixtureMarbles(fixture));
    expect(board).toEqual({
      marbles: fixtureMarbles(fixture), sideToMove: 'black', blackCaptured: 0, whiteCaptured: 0, turnNumber: 0,
    });
    const moves = generateEnrichedLegalMoves(mod, cells, [0, 0], protocol.BLACK);
    expect(moves).toHaveLength(fixture.legalMoveCount);
    expect(moves.map(move => move.notation)).toEqual(fixture.legalMoves);
  });

  it.each(edgeCases)('matches $id', async fixture => {
    const mod = await loadStWasm();
    const opening = toBoard(fixture.position);
    const session = new LocalAiSession({ client: stWasmTestClient(mod) });
    const openingSpy = vi.spyOn(protocol, 'getOpeningBoardDto').mockReturnValue(opening);
    const game = session.createGame({ moveLimit: fixture.rules?.moveLimit });
    openingSpy.mockRestore();
    let snapshot: GameSnapshotDto = await game;

    for (const notation of fixture.setupMoves ?? []) {
      snapshot = await session.submitMove(snapshot.gameId, notation, snapshot.board.turnNumber);
    }
    const cells = protocol.boardMarblesToCells(snapshot.board.marbles);
    const scores: [number, number] = [snapshot.board.blackCaptured, snapshot.board.whiteCaptured];
    const player = protocol.playerToWasm(snapshot.board.sideToMove);
    const moves = generateEnrichedLegalMoves(mod, cells, scores, player);
    const move = moves.find(candidate => candidate.notation === fixture.notation);
    const { expected } = fixture;
    if (expected === null) {
      expect(move).toBeUndefined();
      await expect(session.submitMove(snapshot.gameId, fixture.notation, snapshot.board.turnNumber))
        .rejects.toMatchObject({ status: 400, code: 'illegal_move' });
      return;
    }

    const expectedMove = { ...expected.move, notation: fixture.notation, kind: toToken(expected.move.kind) };
    expect(move).toEqual(expectedMove);
    const { marbles, direction } = move as LegalMoveDto;
    const result = applyWasmMove(mod, cells, scores, player, marbles.map(cell => protocol.NOTATION_TO_INDEX[cell]),
      protocol.DIRECTION_TO_IDX[direction]);
    expect(result.legal).toBe(true);
    expect(result.pushedIdx.map(index => protocol.INDEX_TO_NOTATION[index])).toEqual(expected.move.pushedMarbles);
    expect(result.pushoff).toBe(expected.move.ejectedMarble !== null);
    const updatedMarbles = protocol.cellsToBoardMarbles(result.cells);
    expect(marblesOf(updatedMarbles, 'black')).toEqual(expected.position.black);
    expect(marblesOf(updatedMarbles, 'white')).toEqual(expected.position.white);
    expect(result.scores).toEqual([expected.position.blackCaptured, expected.position.whiteCaptured]);

    snapshot = await session.submitMove(snapshot.gameId, fixture.notation, snapshot.board.turnNumber);
    expect(snapshot.board).toEqual(toBoard(expected.position));
    expect(snapshot.status).toMatchObject({ state: toToken(expected.status), reason: toToken(expected.endReason) });
    if (expected.status !== 'InProgress') expect(snapshot.legalMoves).toEqual([]);
  });
});
