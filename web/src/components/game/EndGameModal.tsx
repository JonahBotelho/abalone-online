import { Trophy, X } from 'lucide-react';
import type { BoardType, GameEndReason, GameSnapshotDto } from '../../types/game';

interface EndGameModalProps {
  snapshot: GameSnapshotDto;
  busy: boolean;
  onRematch: () => void;
  onNewGame: () => void;
  onExit: () => void;
}

function formatReason(reason: GameEndReason, winner: 'black' | 'white' | null): string {
  const winnerName = winner === 'black' ? 'Black' : winner === 'white' ? 'White' : '';
  switch (reason) {
    case 'six_ejections':
      return `6 Marbles Ejected · ${winnerName} wins`;
    case 'resignation':
      return `Resignation · ${winnerName} wins`;
    case 'timeout':
      return `Clock Expired · ${winnerName} wins`;
    case 'draw_agreed':
      return 'Game ended by mutual draw agreement';
    case 'threefold_repetition':
      return 'Draw by threefold position repetition';
    case 'move_limit':
      return winner
        ? `Move limit reached · ${winnerName} leads in captures`
        : 'Move limit reached · Tied in captures';
    default:
      return 'Match complete';
  }
}

function formatBoardLabel(type: BoardType): string {
  switch (type) {
    case 'belgian_daisy':
      return 'Belgian Daisy';
    case 'german_daisy':
      return 'German Daisy';
    default:
      return 'Standard';
  }
}

function formatDuration(totalSeconds: number): string {
  const rounded = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function EndGameModal({
  snapshot,
  busy,
  onRematch,
  onNewGame,
  onExit,
}: EndGameModalProps) {
  const { status, board, moves } = snapshot;
  const title =
    status.state === 'black_won'
      ? 'Black Wins'
      : status.state === 'white_won'
        ? 'White Wins'
        : 'Draw';

  const totalDuration = moves.reduce((sum, m) => sum + m.durationSeconds, 0);
  const avgMoveTime = moves.length > 0 ? totalDuration / moves.length : 0;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="endgame-title">
      <div className="victory-card">
        <button
          type="button"
          className="modal-close-btn"
          onClick={onExit}
          aria-label="Close summary"
          title="Close"
        >
          <X size={18} strokeWidth={2} />
        </button>

        <div className="victory-emblem" aria-hidden="true">
          <Trophy size={26} strokeWidth={1.9} />
        </div>

        <div style={{ textAlign: 'center' }}>
          <h2 id="endgame-title" className="victory-title">
            {title}
          </h2>
          <p className="victory-sub">{formatReason(status.reason, status.winner)}</p>
        </div>

        <div className="victory-score-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="move-dot black" />
            <strong>Black</strong>
          </div>
          <span className="victory-score-val">
            {board.blackCaptured} – {board.whiteCaptured}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <strong>White</strong>
            <span className="move-dot white" />
          </div>
        </div>

        <div className="victory-stats">
          <div className="victory-stat">
            <div className="k">Moves</div>
            <div className="v">{moves.length}</div>
          </div>
          <div className="victory-stat">
            <div className="k">Duration</div>
            <div className="v">{formatDuration(totalDuration)}</div>
          </div>
          <div className="victory-stat">
            <div className="k">Avg Move Time</div>
            <div className="v">{avgMoveTime.toFixed(3)}s</div>
          </div>
          <div className="victory-stat">
            <div className="k">Board</div>
            <div className="v">{formatBoardLabel(snapshot.boardType)}</div>
          </div>
        </div>

        <div className="victory-moves">
          <div className="victory-moves-header">
            <span>Move History</span>
            <span>{moves.length} {moves.length === 1 ? 'move' : 'moves'}</span>
          </div>
          {moves.length === 0 ? (
            <div className="victory-moves-empty">No moves played</div>
          ) : (
            <div className="victory-moves-scroll">
              <table className="victory-moves-table">
                <thead>
                  <tr>
                    <th style={{ width: 38 }}>#</th>
                    <th>Move</th>
                    <th className="right">Time</th>
                  </tr>
                </thead>
                <tbody>
                  {moves.map((move) => (
                    <tr key={move.ply}>
                      <td className="move-ply">{move.ply}</td>
                      <td>
                        <div className="move-cell">
                          <span className={`move-dot ${move.side}`} />
                          <span>{move.notation}</span>
                          {move.kind === 'sumito' && <span className="move-tag">Sumito</span>}
                          {move.kind === 'ejection' && (
                            <span className="move-tag ejection">Ejection</span>
                          )}
                        </div>
                      </td>
                      <td className="move-time">{move.durationSeconds.toFixed(3)}s</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="victory-actions">
          <button type="button" className="btn-primary" disabled={busy} onClick={onRematch}>
            Rematch
          </button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={onNewGame}>
            New Game
          </button>
        </div>
      </div>
    </div>
  );
}
