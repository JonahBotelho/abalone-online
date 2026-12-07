import { useEffect, useMemo, useRef, useState } from 'react';
import { Flag } from 'lucide-react';
import { getMovesForSelection, toggleMarbleSelection } from '../board/selection';
import { HexBoard } from '../components/board/HexBoard';
import { EndGameModal } from '../components/game/EndGameModal';
import { MoveSidebar } from '../components/game/MoveSidebar';
import { PlayerBar } from '../components/game/PlayerBar';
import type { GameSnapshotDto, LegalMoveDto, PlayerColor } from '../types/game';

interface PlayPageProps {
  snapshot: GameSnapshotDto;
  busy: boolean;
  error: string | null;
  onSubmitMove: (move: LegalMoveDto) => void;
  onSyncTimeout: () => void;
  onResign: () => void;
  onOfferDraw: () => void;
  onRematch: () => void;
  onNewGame: () => void;
}

export function PlayPage({
  snapshot,
  busy,
  error,
  onSubmitMove,
  onSyncTimeout,
  onResign,
  onOfferDraw,
  onRematch,
  onNewGame,
}: PlayPageProps) {
  const [selectedMarbles, setSelectedMarbles] = useState<string[]>([]);
  const [flipped, setFlipped] = useState(false);
  const [modalDismissed, setModalDismissed] = useState(false);
  const [resignConfirmOpen, setResignConfirmOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [lastSubmittedMove, setLastSubmittedMove] = useState<LegalMoveDto | null>(null);
  const timeoutSyncedRef = useRef(false);

  const isGameOver = snapshot.status.state !== 'in_progress';

  // Reset selection whenever the turn or game changes
  useEffect(() => {
    setSelectedMarbles([]);
    timeoutSyncedRef.current = false;
  }, [snapshot.gameId, snapshot.board.turnNumber]);

  useEffect(() => {
    setLastSubmittedMove(null);
    setModalDismissed(false);
    setResignConfirmOpen(false);
  }, [snapshot.gameId]);

  useEffect(() => {
    if (isGameOver) {
      setModalDismissed(false);
      setResignConfirmOpen(false);
    }
  }, [isGameOver]);

  // Escape closes confirm dialog or clears selection
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (resignConfirmOpen) {
          setResignConfirmOpen(false);
        } else {
          setSelectedMarbles([]);
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [resignConfirmOpen]);

  // Live clock ticker
  const hasAnyTimer =
    snapshot.clocks.timePerPlayerSeconds !== null ||
    (snapshot.clocks.moveTimeSeconds !== null && snapshot.clocks.moveTimeSeconds !== undefined);

  useEffect(() => {
    if (isGameOver || !hasAnyTimer) {
      return;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [isGameOver, hasAnyTimer, snapshot.clocks.activeTurnStartedAtUtc]);

  const { blackClock, whiteClock, moveClock } = useMemo(() => {
    const baseBlack = snapshot.clocks.blackRemainingSeconds;
    const baseWhite = snapshot.clocks.whiteRemainingSeconds;
    const baseMove = snapshot.clocks.moveTimeSeconds ?? null;
    if (isGameOver || !hasAnyTimer || !snapshot.clocks.activeTurnStartedAtUtc) {
      return { blackClock: baseBlack, whiteClock: baseWhite, moveClock: baseMove };
    }
    const elapsed = Math.max(
      0,
      (nowMs - Date.parse(snapshot.clocks.activeTurnStartedAtUtc)) / 1000,
    );
    const nextMove = baseMove === null ? null : Math.max(0, baseMove - elapsed);
    if (snapshot.board.sideToMove === 'black') {
      return {
        blackClock: baseBlack === null ? null : Math.max(0, baseBlack - elapsed),
        whiteClock: baseWhite,
        moveClock: nextMove,
      };
    }
    return {
      blackClock: baseBlack,
      whiteClock: baseWhite === null ? null : Math.max(0, baseWhite - elapsed),
      moveClock: nextMove,
    };
  }, [snapshot, isGameOver, hasAnyTimer, nowMs]);

  // Sync with server when active total clock OR per-move clock hits 0
  useEffect(() => {
    if (isGameOver || timeoutSyncedRef.current) {
      return;
    }
    const activeRemaining = snapshot.board.sideToMove === 'black' ? blackClock : whiteClock;
    if ((activeRemaining !== null && activeRemaining <= 0) || (moveClock !== null && moveClock <= 0)) {
      timeoutSyncedRef.current = true;
      onSyncTimeout();
    }
  }, [isGameOver, snapshot.board.sideToMove, blackClock, whiteClock, moveClock, onSyncTimeout]);

  const matchingMoves = useMemo(
    () => getMovesForSelection(snapshot.legalMoves, selectedMarbles),
    [snapshot.legalMoves, selectedMarbles],
  );

  function handleMarbleClick(coord: string) {
    if (busy || isGameOver) return;
    setSelectedMarbles((prev) => toggleMarbleSelection(snapshot.legalMoves, prev, coord));
  }

  function handleMoveSelect(move: LegalMoveDto) {
    if (busy || isGameOver) return;
    setLastSubmittedMove(move);
    setSelectedMarbles([]);
    onSubmitMove(move);
  }

  const topColor: PlayerColor = flipped ? 'black' : 'white';
  const bottomColor: PlayerColor = flipped ? 'white' : 'black';

  function playerProps(color: PlayerColor) {
    const isActive = snapshot.board.sideToMove === color;
    return {
      color,
      label: color === 'black' ? 'Black' : 'White',
      capturedCount: color === 'black' ? snapshot.board.blackCaptured : snapshot.board.whiteCaptured,
      remainingSeconds: color === 'black' ? blackClock : whiteClock,
      moveRemainingSeconds: isActive ? moveClock : snapshot.clocks.moveTimeSeconds ?? null,
      isActive,
      isGameOver,
    };
  }

  return (
    <>
      <main className="center-stage">
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
          </div>
        )}

        <PlayerBar {...playerProps(topColor)} />

        <div className="board-wrapper">
          <HexBoard
            board={snapshot.board}
            legalMoves={snapshot.legalMoves}
            selectedMarbles={selectedMarbles}
            flipped={flipped}
            interactive={!busy && !isGameOver}
            lastMove={lastSubmittedMove}
            onMarbleClick={handleMarbleClick}
            onMoveSelect={handleMoveSelect}
            onClearSelection={() => setSelectedMarbles([])}
          />
          <div className="board-hint-bar">
            {isGameOver ? (
              <>
                <span>Match complete</span>
                {modalDismissed && (
                  <button
                    type="button"
                    className="hint-key"
                    onClick={() => setModalDismissed(false)}
                  >
                    Show Summary
                  </button>
                )}
              </>
            ) : selectedMarbles.length > 0 ? (
              <>
                <span>
                  Selected: <strong className="hint-key">{selectedMarbles.join(', ')}</strong>
                </span>
                <span>·</span>
                <span>
                  {matchingMoves.length} legal {matchingMoves.length === 1 ? 'move' : 'moves'}
                </span>
                <span>·</span>
                <span>
                  <span className="hint-key">Esc</span> to clear
                </span>
              </>
            ) : (
              <span>
                {snapshot.board.sideToMove === 'black' ? 'Black' : 'White'} to move · Click 1–3
                aligned marbles
              </span>
            )}
          </div>
        </div>

        <PlayerBar {...playerProps(bottomColor)} />

        {resignConfirmOpen && !isGameOver && (
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="resign-confirm-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setResignConfirmOpen(false);
              }
            }}
          >
            <div className="confirm-card">
              <div className="confirm-emblem" aria-hidden="true">
                <Flag size={24} strokeWidth={1.9} />
              </div>
              <div style={{ textAlign: 'center' }}>
                <h2 id="resign-confirm-title" className="confirm-title">
                  Resign Game?
                </h2>
                <p className="victory-sub">
                  {snapshot.board.sideToMove === 'black' ? 'Black' : 'White'} will forfeit the
                  match and {snapshot.board.sideToMove === 'black' ? 'White' : 'Black'} will win.
                </p>
              </div>
              <div className="confirm-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => setResignConfirmOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-danger-solid"
                  disabled={busy}
                  onClick={() => {
                    setResignConfirmOpen(false);
                    onResign();
                  }}
                >
                  Resign
                </button>
              </div>
            </div>
          </div>
        )}

        {isGameOver && !modalDismissed && (
          <EndGameModal
            snapshot={snapshot}
            busy={busy}
            onRematch={onRematch}
            onNewGame={onNewGame}
            onExit={() => setModalDismissed(true)}
          />
        )}
      </main>

      <MoveSidebar
        snapshot={snapshot}
        busy={busy}
        onFlip={() => setFlipped((f) => !f)}
        onOfferDraw={onOfferDraw}
        onResign={() => setResignConfirmOpen(true)}
      />
    </>
  );
}
