import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Flag, Handshake, RotateCcw, WifiOff } from 'lucide-react';
import { getMovesForSelection, toggleMarbleSelection } from '../board/selection';
import { HexBoard } from '../components/board/HexBoard';
import { EndGameModal } from '../components/game/EndGameModal';
import { MoveSidebar } from '../components/game/MoveSidebar';
import { formatClock, PlayerBar } from '../components/game/PlayerBar';
import type {
  AiDifficulty,
  ConnectionState,
  GameMode,
  GameSnapshotDto,
  LegalMoveDto,
  OnlineRoomSnapshot,
  PlayerColor,
  WasmEngineInfo,
} from '../types/game';

interface PlayPageProps {
  mode: GameMode;
  snapshot: GameSnapshotDto;
  lastMove: LegalMoveDto | null;
  humanSide: PlayerColor;
  aiDifficulty: AiDifficulty;
  aiThinking: boolean;
  engineInfo: WasmEngineInfo | null;
  busy: boolean;
  error: string | null;
  onlineRoom?: OnlineRoomSnapshot | null;
  playerId?: string;
  connectionState?: ConnectionState;
  onSubmitMove: (move: LegalMoveDto) => void;
  onSyncTimeout: () => void;
  onResign: () => void;
  onOfferDraw: () => void;
  onRespondDraw?: (accept: boolean) => void;
  onRematch: () => void;
  onNewGame: () => void;
}

function difficultyLabel(difficulty: AiDifficulty): string {
  return difficulty.charAt(0).toUpperCase() + difficulty.slice(1);
}

export function PlayPage({
  mode,
  snapshot,
  lastMove,
  humanSide,
  aiDifficulty,
  aiThinking,
  engineInfo,
  busy,
  error,
  onlineRoom = null,
  playerId = '',
  connectionState = 'connected',
  onSubmitMove,
  onSyncTimeout,
  onResign,
  onOfferDraw,
  onRespondDraw,
  onRematch,
  onNewGame,
}: PlayPageProps) {
  const [selectedMarbles, setSelectedMarbles] = useState<string[]>([]);
  const [flipped, setFlipped] = useState(
    () => (mode === 'local_ai' || mode === 'online') && humanSide === 'white',
  );
  const [modalDismissed, setModalDismissed] = useState(false);
  const [resignConfirmOpen, setResignConfirmOpen] = useState(false);
  const [restartConfirmOpen, setRestartConfirmOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const timeoutSyncedRef = useRef(false);

  const isGameOver = snapshot.status.state !== 'in_progress';
  const isAiMode = mode === 'local_ai';
  const isOnline = mode === 'online';
  const recoveryDeadline = onlineRoom?.recoveryExpiresAtUtc;
  const recovering = Boolean(recoveryDeadline);
  const isAiTurn = isAiMode && snapshot.board.sideToMove !== humanSide;
  const isMyOnlineTurn = !isOnline || snapshot.board.sideToMove === humanSide;
  const boardInteractive =
    !busy &&
    !aiThinking &&
    !recovering &&
    !isGameOver &&
    !isAiTurn &&
    (!isOnline || (isMyOnlineTurn && connectionState === 'connected'));

  const opponentSeat = isOnline
    ? humanSide === 'black'
      ? onlineRoom?.whiteSeat ?? null
      : onlineRoom?.blackSeat ?? null
    : null;
  const opponentDisconnected =
    isOnline && !isGameOver && opponentSeat !== null && !opponentSeat.isConnected;

  // Reset selection whenever the turn or game changes
  useEffect(() => {
    setSelectedMarbles([]);
    timeoutSyncedRef.current = false;
  }, [snapshot.gameId, snapshot.board.turnNumber]);

  // Auto-orient board so local player's color starts at the bottom in vs Bot & Online games
  useEffect(() => {
    setFlipped((mode === 'local_ai' || mode === 'online') && humanSide === 'white');
    setModalDismissed(false);
    setResignConfirmOpen(false);
    setRestartConfirmOpen(false);
  }, [snapshot.gameId, mode, humanSide]);

  useEffect(() => {
    if (isGameOver) {
      setModalDismissed(false);
      setResignConfirmOpen(false);
      setRestartConfirmOpen(false);
    }
  }, [isGameOver]);

  // Escape closes confirm dialog or clears selection
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (resignConfirmOpen) {
          setResignConfirmOpen(false);
        } else if (restartConfirmOpen) {
          setRestartConfirmOpen(false);
        } else {
          setSelectedMarbles([]);
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [resignConfirmOpen, restartConfirmOpen]);

  // Live clock ticker (also ticks when opponent disconnect grace countdown is active)
  const hasAnyTimer =
    snapshot.clocks.timePerPlayerSeconds !== null ||
    (snapshot.clocks.moveTimeSeconds !== null && snapshot.clocks.moveTimeSeconds !== undefined);

  useEffect(() => {
    if (isGameOver || (!hasAnyTimer && !opponentDisconnected && !recovering)) {
      return;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [isGameOver, hasAnyTimer, opponentDisconnected, recovering, snapshot.clocks.activeTurnStartedAtUtc]);

  const { blackClock, whiteClock, moveClock } = useMemo(() => {
    const baseBlack = snapshot.clocks.blackRemainingSeconds;
    const baseWhite = snapshot.clocks.whiteRemainingSeconds;
    const baseMove = snapshot.clocks.moveTimeSeconds ?? null;
    const started = snapshot.clocks.activeTurnStartedAtUtc;
    const pausedElapsed = snapshot.clocks.pausedTurnElapsedSeconds;
    if (isGameOver || !hasAnyTimer || (!started && pausedElapsed == null)) {
      return { blackClock: baseBlack, whiteClock: baseWhite, moveClock: baseMove };
    }
    const elapsed = pausedElapsed ?? Math.max(0, (nowMs - Date.parse(started!)) / 1000);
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

  const graceRemainingSeconds = useMemo(() => {
    if (!opponentDisconnected || !opponentSeat?.graceExpiresAtUtc) {
      return null;
    }
    return Math.max(0, (Date.parse(opponentSeat.graceExpiresAtUtc) - nowMs) / 1000);
  }, [opponentDisconnected, opponentSeat?.graceExpiresAtUtc, nowMs]);

  // Sync timeout when active total clock OR per-move clock hits 0 (local modes; online uses server TurnTimeoutWorker)
  useEffect(() => {
    if (isOnline || isGameOver || timeoutSyncedRef.current) {
      return;
    }
    const activeRemaining = snapshot.board.sideToMove === 'black' ? blackClock : whiteClock;
    if ((activeRemaining !== null && activeRemaining <= 0) || (moveClock !== null && moveClock <= 0)) {
      timeoutSyncedRef.current = true;
      onSyncTimeout();
    }
  }, [isOnline, isGameOver, snapshot.board.sideToMove, blackClock, whiteClock, moveClock, onSyncTimeout]);

  const matchingMoves = useMemo(
    () => getMovesForSelection(snapshot.legalMoves, selectedMarbles),
    [snapshot.legalMoves, selectedMarbles],
  );

  function handleMarbleClick(coord: string) {
    if (!boardInteractive) return;
    setSelectedMarbles((prev) => toggleMarbleSelection(snapshot.legalMoves, prev, coord));
  }

  function handleMoveSelect(move: LegalMoveDto) {
    if (!boardInteractive) return;
    setSelectedMarbles([]);
    onSubmitMove(move);
  }

  const topColor: PlayerColor = flipped ? 'black' : 'white';
  const bottomColor: PlayerColor = flipped ? 'white' : 'black';

  const blackOnlineName = onlineRoom?.blackSeat?.displayName ?? 'Black';
  const whiteOnlineName = onlineRoom?.whiteSeat?.displayName ?? 'White';

  function playerLabel(color: PlayerColor): string {
    if (isOnline) {
      const seat = color === 'black' ? onlineRoom?.blackSeat : onlineRoom?.whiteSeat;
      const baseName = seat?.displayName ?? (color === 'black' ? 'Black' : 'White');
      return color === humanSide ? `${baseName} (You)` : baseName;
    }
    if (!isAiMode) {
      return color === 'black' ? 'Black' : 'White';
    }
    return color === humanSide ? 'You' : `Sumito-Q (${difficultyLabel(aiDifficulty)})`;
  }

  function playerProps(color: PlayerColor) {
    const isActive = snapshot.board.sideToMove === color;
    const seat = isOnline
      ? color === 'black'
        ? onlineRoom?.blackSeat ?? null
        : onlineRoom?.whiteSeat ?? null
      : null;
    const seatConnected = isOnline
      ? color === humanSide
        ? connectionState === 'connected'
        : seat?.isConnected ?? false
      : true;
    return {
      color,
      label: playerLabel(color),
      capturedCount: color === 'black' ? snapshot.board.blackCaptured : snapshot.board.whiteCaptured,
      remainingSeconds: color === 'black' ? blackClock : whiteClock,
      moveRemainingSeconds: isActive ? moveClock : snapshot.clocks.moveTimeSeconds ?? null,
      isActive,
      isGameOver,
      isThinking: isAiMode && isActive && color !== humanSide && aiThinking,
      isOnline,
      isConnected: seatConnected,
      isReconnecting: isOnline && !seatConnected,
    };
  }

  const normalizedPlayerId = playerId.toLowerCase();
  const pendingDraw = isOnline ? onlineRoom?.pendingDrawOffer ?? null : null;
  const pendingDrawOfferedByMe =
    pendingDraw !== null && pendingDraw.offeredByPlayerId.toLowerCase() === normalizedPlayerId;
  const pendingDrawOfferedByOpponent =
    pendingDraw !== null && pendingDraw.offeredByPlayerId.toLowerCase() !== normalizedPlayerId;

  const rematchReadySet = new Set(
    (onlineRoom?.rematchReadyPlayerIds ?? []).map((id) => id.toLowerCase()),
  );
  const rematchPending = isOnline && rematchReadySet.has(normalizedPlayerId);
  const opponentRematchReady =
    isOnline &&
    opponentSeat !== null &&
    rematchReadySet.has(opponentSeat.playerId.toLowerCase());

  const resigningName =
    isAiMode || isOnline ? 'You' : snapshot.board.sideToMove === 'black' ? 'Black' : 'White';
  const opponentName = isOnline
    ? opponentSeat?.displayName ?? 'Opponent'
    : isAiMode
      ? 'Sumito-Q'
      : snapshot.board.sideToMove === 'black'
        ? 'White'
        : 'Black';

  return (
    <>
      <main className="center-stage">
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
          </div>
        )}

        {isOnline && connectionState === 'reconnecting' && !isGameOver && (
          <div className="status-banner info" role="status">
            <WifiOff size={15} />
            <span>Connection interrupted · Reconnecting to room...</span>
          </div>
        )}

        {recovering && recoveryDeadline && (
          <div className="status-banner warning" role="status" data-testid="server-recovery-banner">
            <WifiOff size={15} />
            <span>Clocks paused until both players reconnect · {formatClock(Math.max(0, (Date.parse(recoveryDeadline) - nowMs) / 1000))}</span>
          </div>
        )}

        {opponentDisconnected && !recovering && (
          <div className="status-banner warning" role="status" data-testid="opponent-disconnect-banner">
            <AlertTriangle size={15} />
            <span>
              <strong>{opponentSeat?.displayName ?? 'Opponent'}</strong> disconnected · Waiting to
              reconnect
              {graceRemainingSeconds !== null && (
                <>
                  {' · '}Forfeit in <strong>{formatClock(graceRemainingSeconds)}</strong>
                </>
              )}
            </span>
          </div>
        )}

        <PlayerBar {...playerProps(topColor)} />

        <div className="board-wrapper">
          <HexBoard
            board={snapshot.board}
            legalMoves={snapshot.legalMoves}
            selectedMarbles={selectedMarbles}
            flipped={flipped}
            interactive={boardInteractive}
            lastMove={lastMove}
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
            ) : recovering ? <span>Match paused</span> : aiThinking || isAiTurn ? (
              <span className="thinking-status">
                <span className="thinking-dot" aria-hidden="true" />
                Sumito-Q is thinking...
              </span>
            ) : isOnline && !isMyOnlineTurn ? (
              <span className="thinking-status">
                <span className="thinking-dot" aria-hidden="true" />
                Waiting for {opponentSeat?.displayName ?? 'opponent'} to move...
              </span>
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
                {isAiMode || isOnline
                  ? 'Your turn · Click 1–3 aligned marbles'
                  : `${snapshot.board.sideToMove === 'black' ? 'Black' : 'White'} to move · Click 1–3 aligned marbles`}
              </span>
            )}
          </div>
        </div>

        {pendingDrawOfferedByOpponent && !isGameOver && !recovering && onRespondDraw && (
          <div className="draw-offer-bar" role="status" data-testid="incoming-draw-offer">
            <div className="draw-offer-copy">
              <Handshake size={16} />
              <span>
                <strong>{opponentSeat?.displayName ?? 'Opponent'}</strong> offered a draw
              </span>
            </div>
            <div className="draw-offer-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => onRespondDraw(false)}
              >
                Decline
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={busy}
                onClick={() => onRespondDraw(true)}
              >
                Accept Draw
              </button>
            </div>
          </div>
        )}

        <PlayerBar {...playerProps(bottomColor)} />

        {resignConfirmOpen && !isGameOver && !recovering && (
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
                  {resigningName} will forfeit the match and {opponentName} will win.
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

        {restartConfirmOpen && !isGameOver && !recovering && (
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="restart-confirm-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setRestartConfirmOpen(false);
              }
            }}
          >
            <div className="confirm-card neutral">
              <div className="confirm-emblem neutral" aria-hidden="true">
                <RotateCcw size={22} strokeWidth={1.9} />
              </div>
              <div style={{ textAlign: 'center' }}>
                <h2 id="restart-confirm-title" className="confirm-title">
                  Restart Game?
                </h2>
                <p className="victory-sub">
                  Current match progress will be cleared and a new game will start with the same settings.
                </p>
              </div>
              <div className="confirm-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => setRestartConfirmOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy}
                  onClick={() => {
                    setRestartConfirmOpen(false);
                    onRematch();
                  }}
                >
                  Restart
                </button>
              </div>
            </div>
          </div>
        )}

        {isGameOver && !modalDismissed && (
          <EndGameModal
            mode={mode}
            humanSide={humanSide}
            snapshot={snapshot}
            busy={busy}
            blackName={isOnline ? blackOnlineName : undefined}
            whiteName={isOnline ? whiteOnlineName : undefined}
            rematchPending={rematchPending}
            opponentRematchReady={opponentRematchReady}
            ranked={onlineRoom?.matchMode === 'ranked'}
            onRematch={onRematch}
            onNewGame={onNewGame}
            onExit={() => setModalDismissed(true)}
          />
        )}
      </main>

      <MoveSidebar
        mode={mode}
        aiDifficulty={aiDifficulty}
        engineInfo={engineInfo}
        snapshot={snapshot}
        busy={busy || recovering}
        onlineRoom={onlineRoom}
        connectionState={connectionState}
        pendingDrawOfferedByMe={pendingDrawOfferedByMe}
        pendingDrawOfferedByOpponent={pendingDrawOfferedByOpponent}
        onFlip={() => setFlipped((f) => !f)}
        onOfferDraw={onOfferDraw}
        onRestart={() => {
          if (isGameOver) {
            onRematch();
          } else {
            setRestartConfirmOpen(true);
          }
        }}
        onResign={() => setResignConfirmOpen(true)}
      />
    </>
  );
}
