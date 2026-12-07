import { Trophy, X } from 'lucide-react';
import type {
  BoardType,
  GameEndReason,
  GameMode,
  GameSnapshotDto,
  PlayerColor,
} from '../../types/game';

interface EndGameModalProps {
  mode: GameMode;
  humanSide: PlayerColor;
  snapshot: GameSnapshotDto;
  busy: boolean;
  blackName?: string;
  whiteName?: string;
  rematchPending?: boolean;
  opponentRematchReady?: boolean;
  ranked?: boolean;
  onRematch: () => void;
  onNewGame: () => void;
  onExit: () => void;
}

function formatReason(
  reason: GameEndReason,
  winner: PlayerColor | null,
  mode: GameMode,
  humanSide: PlayerColor,
  blackName: string,
  whiteName: string,
): string {
  const winnerName =
    winner === null
      ? ''
      : mode === 'local_ai'
        ? winner === humanSide
          ? 'You win'
          : 'Sumito-Q wins'
        : mode === 'online'
          ? winner === humanSide
            ? 'You win'
            : `${winner === 'black' ? blackName : whiteName} wins`
          : winner === 'black'
            ? 'Black wins'
            : 'White wins';
  switch (reason) {
    case 'six_ejections':
      return `6 Marbles Ejected · ${winnerName}`;
    case 'resignation':
      return `Resignation · ${winnerName}`;
    case 'timeout':
      return `Clock Expired · ${winnerName}`;
    case 'abandoned':
      return winner ? `Player Disconnected · ${winnerName}` : 'Neither player reconnected after the server restarted';
    case 'draw_agreed':
      return 'Game ended by mutual draw agreement';
    case 'threefold_repetition':
      return 'Draw by threefold position repetition';
    case 'move_limit':
      return winner
        ? `Move limit reached · ${winnerName}`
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
  mode,
  humanSide,
  snapshot,
  busy,
  blackName,
  whiteName,
  rematchPending = false,
  opponentRematchReady = false,
  ranked = false,
  onRematch,
  onNewGame,
  onExit,
}: EndGameModalProps) {
  const { status, board, moves } = snapshot;
  const isPersonalMode = mode === 'local_ai' || mode === 'online';
  const title =
    status.reason === 'abandoned' && status.winner === null ? 'Match abandoned' : status.state === 'draw'
      ? 'Draw'
      : isPersonalMode
        ? status.winner === humanSide
          ? 'Victory'
          : 'Defeat'
        : status.state === 'black_won'
          ? 'Black Wins'
          : 'White Wins';

  const resolvedBlackLabel =
    blackName ?? (mode === 'local_ai' ? (humanSide === 'black' ? 'You' : 'Sumito-Q') : 'Black');
  const resolvedWhiteLabel =
    whiteName ?? (mode === 'local_ai' ? (humanSide === 'white' ? 'You' : 'Sumito-Q') : 'White');

  const totalDuration = moves.reduce((sum, m) => sum + m.durationSeconds, 0);
  const avgMoveTime = moves.length > 0 ? totalDuration / moves.length : 0;

  const rematchLabel =
    ranked ? 'Find ranked match' : mode === 'online'
      ? rematchPending
        ? 'Waiting for Opponent...'
        : opponentRematchReady
          ? 'Accept Rematch'
          : 'Rematch'
      : 'Rematch';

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
          <p className="victory-sub">
            {formatReason(
              status.reason,
              status.winner,
              mode,
              humanSide,
              resolvedBlackLabel,
              resolvedWhiteLabel,
            )}
          </p>
        </div>

        <div className="victory-score-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="move-dot black" />
            <strong>{resolvedBlackLabel}</strong>
          </div>
          <span className="victory-score-val">
            {board.blackCaptured} – {board.whiteCaptured}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <strong>{resolvedWhiteLabel}</strong>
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
            <span>
              {moves.length} {moves.length === 1 ? 'move' : 'moves'}
            </span>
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
                          {move.kind === 'pass' && <span className="move-tag pass">Skipped</span>}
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
          <button
            type="button"
            className="btn-primary"
            disabled={busy || rematchPending}
            onClick={onRematch}
          >
            {rematchLabel}
          </button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={onNewGame}>
            {mode === 'online' ? 'Leave Room' : 'New Game'}
          </button>
        </div>
      </div>
    </div>
  );
}
