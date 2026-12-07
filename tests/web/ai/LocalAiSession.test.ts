import agents from '../../../web/public/wasm/agents.json';
import { SearchCancelledError, type AiEngineClient } from '../../../web/src/ai/aiClient';
import { generateEnrichedLegalMoves, searchWasmMove } from '../../../web/src/ai/wasmEngineCore';
import {
  boardMarblesToCells, playerToWasm, resolveDifficultyPreset, selectThreadConfig,
} from '../../../web/src/ai/wasmProtocol';
import { LocalAiSession } from '../../../web/src/session/LocalAiSession';
import type { AiDifficulty, BoardType } from '../../../web/src/types/game';
import { loadStWasm, stWasmTestClient } from './stWasmTestClient';

describe('Sumito-Q configuration', () => {
  it.each([
    [true, true, 16, true, 4],
    [true, true, 4, true, 3],
    [true, true, 2, true, 1],
    [true, false, 8, false, 4],
    [false, true, 8, false, 4],
    [true, true, 1, false, 1],
    [true, true, 0, false, 1],
  ] as const)('selects threads for isolation %s, SAB %s and %i cores', (isolated, hasSharedMemory, cores, canUseThreads, maxThreads) => {
    expect(selectThreadConfig(isolated, hasSharedMemory, cores)).toEqual({ canUseThreads, maxThreads });
  });

  const presets = [
    ['easy', 2, 0, ['default', 'default', 'default']],
    ['medium', 3, 0, ['jonah', 'jonah', 'jonah']],
    ['hard', 4, 3, ['kyle', 'kyle', 'kyle']],
    ['master', 5, 6, ['tournament-standard', 'tournament-belgian-1', 'tournament-german-1']],
  ] as const satisfies readonly [AiDifficulty, number, number, readonly string[]][];
  const boards: BoardType[] = ['standard', 'belgian_daisy', 'german_daisy'];

  it.each(presets)('resolves %s for all openings', (difficulty, depth, maxQuiescenceDepth, ids) => {
    boards.forEach((board, index) => {
      const agent = agents.agents.find(item => item.id === ids[index])!;
      expect(resolveDifficultyPreset(difficulty, board, agents.agents)).toEqual({
        difficulty, depth, maxQuiescenceDepth, presetId: agent.id,
        label: agent.label, tieBreak: agent.tie_break, weights: agent.weights,
      });
    });
  });

  it('uses the default or first available agent when a tier preset is missing', () => {
    const [defaultAgent, kyle] = agents.agents;
    expect(resolveDifficultyPreset('master', 'standard', [kyle, defaultAgent]).presetId).toBe('default');
    expect(resolveDifficultyPreset('master', 'standard', [kyle]).presetId).toBe('kyle');
  });
});

describe('LocalAiSession with ST WASM', () => {
  it('plays a human turn and searches an AI turn with accurate durations and increments', async () => {
    const mod = await loadStWasm();
    const client = stWasmTestClient(mod);
    let now = 10000;
    const search = vi.spyOn(client, 'search').mockImplementation(async params => {
      now = 12693;
      return searchWasmMove(mod, params);
    });
    const session = new LocalAiSession({ client, nowMs: () => now });
    const opening = await session.createGame({ aiDifficulty: 'easy', timePerPlayerSeconds: 60, incrementSeconds: 2 });
    expect((await session.getOpeningPreview('standard')).board).toEqual(opening.board);
    expect(await session.checkHealth()).toBe(true);
    expect(await session.getEngineInfo()).toMatchObject({ mode: 'st', threaded: false });
    expect(session.getHumanSide(opening.gameId)).toBe('black');
    expect(session.getDifficulty(opening.gameId)).toBe('easy');

    now = 11234.6;
    await expect(session.submitMove(opening.gameId, opening.legalMoves[0].notation, 2))
      .rejects.toMatchObject({ status: 409, code: 'turn_mismatch' });
    const human = await session.submitMove(opening.gameId, opening.legalMoves[0].notation, 0);
    expect(human.board).toMatchObject({ turnNumber: 1, sideToMove: 'white' });
    expect(human.moves[0].durationSeconds).toBe(1.235);
    expect(human.clocks.blackRemainingSeconds).toBeCloseTo(60.7654);
    expect(human.clocks.whiteRemainingSeconds).toBe(60);

    const { snapshot, move, meta } = await session.requestAiMove(opening.gameId);
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ depth: 2, timeBudgetMs: 59850, player: 2 }));
    expect(human.legalMoves).toContainEqual(move);
    expect(meta).toMatchObject({ presetId: 'default', decisionSource: 'search', completedDepth: 2, timedOut: false });
    expect(meta.nodes).toBeGreaterThan(0);
    expect(snapshot.board).toMatchObject({ turnNumber: 2, sideToMove: 'black', blackCaptured: 0, whiteCaptured: 0 });
    expect(snapshot.moves[1]).toMatchObject({ side: 'white', durationSeconds: 1.458, notation: move.notation });
    expect(snapshot.clocks.whiteRemainingSeconds).toBeCloseTo(60.5416);
    expect(snapshot.legalMoves).toEqual(generateEnrichedLegalMoves(
      mod, boardMarblesToCells(snapshot.board.marbles), [0, 0], playerToWasm('black'),
    ));
  });

  it('lets the AI play a random Black opening when the human chooses White', async () => {
    const client = stWasmTestClient(await loadStWasm());
    const search = vi.spyOn(client, 'search');
    const session = new LocalAiSession({ client, random: () => 0.5 });
    const opening = await session.createGame({ humanSide: 'white', boardType: 'german_daisy', aiDifficulty: 'master' });
    const { snapshot, move, meta } = await session.requestAiMove(opening.gameId);
    expect(opening.board.turnNumber).toBe(0);
    expect(move).toEqual(opening.legalMoves[40]);
    expect(snapshot.board).toMatchObject({ turnNumber: 1, sideToMove: 'white' });
    expect(meta).toMatchObject({ presetId: 'tournament-german-1', decisionSource: 'opening_random' });
    expect(search).not.toHaveBeenCalled();
  });

  it.each(['cancel', 'resign', 'draw', 'new game'] as const)('%s rejects a pending AI search and ignores its late result', async action => {
    const realClient = stWasmTestClient(await loadStWasm());
    let started!: () => void;
    let complete!: () => void;
    const searchStarted = new Promise<void>(resolve => { started = resolve; });
    const search = vi.fn<AiEngineClient['search']>(async params => {
      const result = await realClient.search(params);
      return new Promise(resolve => {
        complete = () => resolve(result);
        started();
      });
    });
    const reset = vi.fn();
    const client = { ...realClient, search, cancelAndReset: reset };
    const apply = vi.spyOn(client, 'applyMove');
    const session = new LocalAiSession({ client, nowMs: () => 1000 });
    const opening = await session.createGame({ aiDifficulty: 'easy' });
    const human = await session.submitMove(opening.gameId, opening.legalMoves[0].notation, 0);
    const turn = session.requestAiMove(opening.gameId);
    const rejection = expect(turn).rejects.toBeInstanceOf(SearchCancelledError);
    await searchStarted;

    if (action === 'cancel') session.cancelAiSearch();
    if (action === 'resign') {
      const snapshot = await session.resign(opening.gameId, 'black');
      expect(snapshot.status).toEqual({ state: 'white_won', reason: 'resignation', winner: 'white' });
      expect(snapshot.legalMoves).toEqual([]);
    }
    if (action === 'draw') {
      const snapshot = await session.agreeDraw(opening.gameId);
      expect(snapshot.status).toEqual({ state: 'draw', reason: 'draw_agreed', winner: null });
      expect(snapshot.legalMoves).toEqual([]);
    }
    const latest = action === 'new game' ? await session.createGame({ boardType: 'belgian_daisy' }) : human;
    await rejection;
    expect(reset).toHaveBeenCalledOnce();
    complete();
    const after = await session.getGame(latest.gameId);
    expect(after.board).toEqual(latest.board);
    expect(after.moves).toEqual(latest.moves);
    expect(apply).toHaveBeenCalledOnce();
  });

  it('skips the active player turn when the per-move clock expires while total time remains', async () => {
    let now = 10000;
    const session = new LocalAiSession({ client: stWasmTestClient(await loadStWasm()), nowMs: () => now });
    const opening = await session.createGame({ timePerPlayerSeconds: 30, incrementSeconds: 5, moveTimeSeconds: 3 });
    now += 2999;
    expect((await session.getGame(opening.gameId)).board.turnNumber).toBe(0);
    now += 1;
    const skipped = await session.getGame(opening.gameId);
    expect(skipped.status).toEqual({ state: 'in_progress', reason: 'none', winner: null });
    expect(skipped.board.sideToMove).toBe('white');
    expect(skipped.board.turnNumber).toBe(1);
    expect(skipped.moves).toEqual([
      { ply: 1, side: 'black', notation: 'PASS', kind: 'pass', durationSeconds: 3 },
    ]);
    expect(skipped.clocks).toMatchObject({
      blackRemainingSeconds: 27,
      whiteRemainingSeconds: 30,
      activeTurnStartedAtUtc: new Date(now).toISOString(),
    });
    expect(skipped.legalMoves.length).toBeGreaterThan(0);
  });

  it('ends the game on timeout when the total player clock expires', async () => {
    let now = 10000;
    const session = new LocalAiSession({ client: stWasmTestClient(await loadStWasm()), nowMs: () => now });
    const opening = await session.createGame({ timePerPlayerSeconds: 2, moveTimeSeconds: 8 });
    now += 1999;
    expect((await session.getGame(opening.gameId)).status.state).toBe('in_progress');
    now++;
    const expired = await session.getGame(opening.gameId);
    expect(expired.status).toEqual({ state: 'white_won', reason: 'timeout', winner: 'white' });
    expect(expired.clocks).toMatchObject({ blackRemainingSeconds: 0, activeTurnStartedAtUtc: null });
    expect(expired.board.turnNumber).toBe(0);
    expect(expired.legalMoves).toEqual([]);
  });
});
