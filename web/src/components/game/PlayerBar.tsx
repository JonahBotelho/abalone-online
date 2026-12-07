import type { PlayerColor } from '../../types/game';

interface PlayerBarProps {
  color: PlayerColor;
  label: string;
  capturedCount: number;
  remainingSeconds: number | null;
  moveRemainingSeconds: number | null;
  isActive: boolean;
  isGameOver: boolean;
  isThinking?: boolean;
  isOnline?: boolean;
  isConnected?: boolean;
  isReconnecting?: boolean;
}

export function formatClock(seconds: number | null): string {
  if (seconds === null) {
    return '∞';
  }
  const clamped = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function PlayerBar({
  color,
  label,
  capturedCount,
  remainingSeconds,
  moveRemainingSeconds,
  isActive,
  isGameOver,
  isThinking = false,
  isOnline = false,
  isConnected = true,
  isReconnecting = false,
}: PlayerBarProps) {
  const capturedPipClass = color === 'black' ? 'captured-white' : 'captured-black';
  const active = isActive && !isGameOver;
  const showMovePill = active && moveRemainingSeconds !== null && remainingSeconds !== null;
  const primarySeconds = remainingSeconds !== null ? remainingSeconds : moveRemainingSeconds;
  const lowTime =
    (remainingSeconds !== null && remainingSeconds <= 30) ||
    (active && moveRemainingSeconds !== null && moveRemainingSeconds <= 5);

  return (
    <div className={`player-bar${active ? ' active' : ''}`} data-player-bar={color}>
      <div className="player-identity">
        <div className="player-emblem" aria-hidden="true">
          <span className={`move-dot ${color}`} style={{ width: 20, height: 20 }} />
          {isOnline && (
            <span
              className={`presence-dot${isConnected && !isReconnecting ? ' online' : ' offline'}`}
              title={isConnected && !isReconnecting ? 'Connected' : 'Disconnected'}
            />
          )}
        </div>
        <div>
          <div className="player-name-row">
            <span className="player-name">{label}</span>
            {isOnline && isReconnecting && !isGameOver && (
              <span className="turn-chip reconnecting">Reconnecting</span>
            )}
            {active && !isReconnecting && (
              <span className={`turn-chip${isThinking ? ' thinking' : ''}`}>
                {isThinking ? 'Thinking...' : 'To Move'}
              </span>
            )}
          </div>
          <div className="capture-pips" aria-label={`${capturedCount} of 6 opponent marbles ejected`}>
            {Array.from({ length: 6 }, (_, i) => (
              <span
                key={i}
                className={`pip${i < capturedCount ? ` ${capturedPipClass}` : ''}`}
              />
            ))}
            <span className="capture-count">{capturedCount}/6</span>
          </div>
        </div>
      </div>

      <div className="clock-group">
        {showMovePill && (
          <div
            className={`move-clock-pill${moveRemainingSeconds <= 5 ? ' low-time' : ''}`}
            title="Remaining time for this move"
          >
            Move {Math.max(0, Math.ceil(moveRemainingSeconds))}s
          </div>
        )}
        <div className={`clock-box${lowTime ? ' low-time' : ''}`} aria-label={`${label} clock`}>
          {formatClock(primarySeconds)}
        </div>
      </div>
    </div>
  );
}
