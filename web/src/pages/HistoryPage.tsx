import { useEffect, useState } from 'react';
import { HexBoard } from '../components/board/HexBoard';
import type { AccountClient } from '../realtime/accountClient';
import type { BoardDto, BoardType, GameStatusDto, MoveRecordDto, PlayerColor } from '../types/game';

interface MatchHistoryItem {
  gameId: string;
  boardType: BoardType;
  blackName: string;
  whiteName: string;
  playerColor: PlayerColor;
  status: GameStatusDto;
  finishedAtUtc: string;
  moveCount: number;
  matchMode?: 'ranked' | 'unranked' | 'private';
}

interface MatchPage {
  matches: MatchHistoryItem[];
  nextOffset: number | null;
}

interface ReplayPage {
  moveCount: number;
  frames: Array<{ board: BoardDto; move: MoveRecordDto | null }>;
}

const HISTORY_PAGE_SIZE = 20;
const REPLAY_PAGE_SIZE = 32;

function matchResult({ status, playerColor }: MatchHistoryItem): string {
  if (status.winner) return status.winner === playerColor ? 'Win' : 'Loss';
  return status.reason === 'abandoned' ? 'Abandoned' : 'Draw';
}

export function HistoryPage({ account }: { account: AccountClient }) {
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<MatchPage | null>(null);
  const [selected, setSelected] = useState<MatchHistoryItem | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setError('');
    account.get<MatchPage>(`/api/games?offset=${offset}&limit=${HISTORY_PAGE_SIZE}`, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setPage(result); })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [account, offset, refresh]);

  if (selected) return <MatchReplay account={account} match={selected} onBack={() => setSelected(null)} />;

  return (
    <main className="history-view" aria-labelledby="history-title">
      <h1 id="history-title">Match History</h1>
      {error ? <>
        <p className="error-banner" role="alert">{error}</p>
        <button type="button" className="btn-secondary" onClick={() => setRefresh((key) => key + 1)}>Retry</button>
      </> : !page ? <p role="status">Loading matches…</p> : page.matches.length === 0 ? (
        <p>Finished private matches will appear here.</p>
      ) : (
        <ul className="history-list">
          {page.matches.map((match) => (
            <li key={match.gameId}>
              <button type="button" className="history-match" onClick={() => setSelected(match)}>
                <span><strong>{matchResult(match)}</strong> against {match.playerColor === 'black' ? match.whiteName : match.blackName}</span>
                <span className="history-match-detail">{new Date(match.finishedAtUtc).toLocaleString()} · {match.moveCount} turns · {match.matchMode === 'ranked' ? 'Ranked · ' : match.matchMode === 'unranked' ? 'Unranked · ' : ''}View replay</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {page && (offset > 0 || page.nextOffset !== null) && (
        <nav className="history-controls" aria-label="History pages">
          <button type="button" className="btn-secondary" disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - HISTORY_PAGE_SIZE))}>Previous page</button>
          <button type="button" className="btn-secondary" disabled={page.nextOffset === null}
            onClick={() => { if (page.nextOffset !== null) setOffset(page.nextOffset); }}>Next page</button>
        </nav>
      )}
    </main>
  );
}

function MatchReplay({ account, match, onBack }: { account: AccountClient; match: MatchHistoryItem; onBack: () => void }) {
  const [turn, setTurn] = useState(0);
  const [page, setPage] = useState<ReplayPage | null>(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const start = Math.floor(turn / REPLAY_PAGE_SIZE) * REPLAY_PAGE_SIZE;
  const frame = page?.frames.find(({ board }) => board.turnNumber === turn);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    account.get<ReplayPage>(`/api/games/${match.gameId}?from=${start}&count=${REPLAY_PAGE_SIZE}`, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setPage(result); })
      .catch((failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [account, match.gameId, start, refresh]);

  return (
    <main className="history-view replay-view" aria-labelledby="replay-title">
      <button type="button" className="btn-secondary" onClick={onBack}>Back to History</button>
      <h1 id="replay-title">{match.blackName} vs {match.whiteName}</h1>
      <p>{matchResult(match)} · {match.status.reason.replaceAll('_', ' ')}</p>
      <div className="replay-board">
        {error ? <>
          <p className="error-banner" role="alert">{error}</p>
          <button type="button" className="btn-secondary" onClick={() => setRefresh((key) => key + 1)}>Retry</button>
        </> : frame ? <HexBoard board={frame.board} flipped={match.playerColor === 'white'} interactive={false} />
          : <p role="status">Loading position…</p>}
      </div>
      <p aria-live="polite" aria-atomic="true">{turn === 0 ? 'Opening position' : `Turn ${turn} of ${match.moveCount}`}
        {frame?.move ? ` · ${frame.move.kind === 'pass' ? 'Pass' : frame.move.notation}` : ''}</p>
      <nav className="history-controls" aria-label="Replay controls">
        <button type="button" className="btn-secondary" disabled={turn === 0} onClick={() => setTurn(0)}>Start</button>
        <button type="button" className="btn-secondary" disabled={turn === 0}
          onClick={() => setTurn((value) => Math.max(0, value - 1))}>Previous</button>
        <button type="button" className="btn-secondary" disabled={turn >= match.moveCount}
          onClick={() => setTurn((value) => Math.min(match.moveCount, value + 1))}>Next</button>
        <button type="button" className="btn-secondary" disabled={turn >= match.moveCount}
          onClick={() => setTurn(match.moveCount)}>End</button>
      </nav>
    </main>
  );
}
