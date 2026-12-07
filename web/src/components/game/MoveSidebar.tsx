import { useEffect, useRef, useState } from 'react';
import type { AiDifficulty, BoardType, GameMode, GameSnapshotDto, WasmEngineInfo } from '../../types/game';

interface MoveSidebarProps {
  mode: GameMode;
  aiDifficulty: AiDifficulty;
  engineInfo: WasmEngineInfo | null;
  snapshot: GameSnapshotDto;
  busy: boolean;
  onFlip: () => void;
  onOfferDraw: () => void;
  onResign: () => void;
}

function boardTypeLabel(boardType: BoardType): string {
  switch (boardType) {
    case 'belgian_daisy':
      return 'Belgian Daisy';
    case 'german_daisy':
      return 'German Daisy';
    default:
      return 'Standard';
  }
}

export function MoveSidebar({
  mode,
  aiDifficulty,
  engineInfo,
  snapshot,
  busy,
  onFlip,
  onOfferDraw,
  onResign,
}: MoveSidebarProps) {
  const [activeTab, setActiveTab] = useState<'moves' | 'info'>('moves');
  const [confirmDraw, setConfirmDraw] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isOver = snapshot.status.state !== 'in_progress';

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [snapshot.moves.length]);

  useEffect(() => {
    setConfirmDraw(false);
  }, [snapshot.gameId, snapshot.board.turnNumber, isOver]);

  const moveTimeLabel =
    snapshot.clocks.moveTimeSeconds == null
      ? 'Unlimited'
      : snapshot.clocks.moveTimeSeconds === 60
        ? '1m'
        : `${snapshot.clocks.moveTimeSeconds}s`;

  const timeControlLabel =
    snapshot.clocks.timePerPlayerSeconds === null
      ? 'Unlimited'
      : `${Math.round(snapshot.clocks.timePerPlayerSeconds / 60)}m + ${snapshot.clocks.incrementSeconds}s`;

  function handleDrawClick() {
    if (confirmDraw) {
      setConfirmDraw(false);
      onOfferDraw();
    } else {
      setConfirmDraw(true);
    }
  }

  return (
    <aside className="right-sidebar" aria-label="Game panel">
      <div className="sidebar-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'moves'}
          className={`sidebar-tab${activeTab === 'moves' ? ' active' : ''}`}
          onClick={() => setActiveTab('moves')}
        >
          Moves
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'info'}
          className={`sidebar-tab${activeTab === 'info' ? ' active' : ''}`}
          onClick={() => setActiveTab('info')}
        >
          Match Info
        </button>
      </div>

      {activeTab === 'moves' ? (
        <div className="move-log-wrap">
          {snapshot.moves.length === 0 ? (
            <div className="empty-moves">
              <strong>No moves yet</strong>
              <span>Click 1–3 aligned Black marbles, then click a highlighted destination.</span>
            </div>
          ) : (
            <table className="move-table">
              <thead>
                <tr>
                  <th style={{ width: 46 }}>#</th>
                  <th>Move</th>
                  <th className="right">Time</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.moves.map((move, index) => {
                  const isLatest = index === snapshot.moves.length - 1;
                  return (
                    <tr key={move.ply} className={isLatest ? 'latest' : undefined}>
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
                  );
                })}
              </tbody>
            </table>
          )}
          <div ref={bottomRef} />
        </div>
      ) : (
        <div className="match-info-panel">
          <div className="info-grid">
            <div className="info-tile">
              <div className="info-k">Board Type</div>
              <div className="info-v">{boardTypeLabel(snapshot.boardType)}</div>
            </div>
            <div className="info-tile">
              <div className="info-k">Time Control</div>
              <div className="info-v">{timeControlLabel}</div>
            </div>
            <div className="info-tile">
              <div className="info-k">Move Time</div>
              <div className="info-v">{moveTimeLabel}</div>
            </div>
            <div className="info-tile">
              <div className="info-k">Move Limit</div>
              <div className="info-v">
                {snapshot.rules.moveLimit === null ? 'None' : snapshot.rules.moveLimit}
              </div>
            </div>
            <div className="info-tile">
              <div className="info-k">Legal Moves</div>
              <div className="info-v">{snapshot.legalMoves.length}</div>
            </div>
            <div className="info-tile">
              <div className="info-k">Mode</div>
              <div className="info-v">
                {mode === 'local_ai'
                  ? `vs Bot (${aiDifficulty.charAt(0).toUpperCase() + aiDifficulty.slice(1)})`
                  : 'Pass & Play'}
              </div>
            </div>
            {mode === 'local_ai' && engineInfo && (
              <div className="info-tile">
                <div className="info-k">AI Runtime</div>
                <div className="info-v">
                  {engineInfo.mode === 'mt' ? `WASM MT (${engineInfo.maxThreads}T)` : 'WASM ST'}
                </div>
              </div>
            )}
          </div>

          <div className="guide-box">
            <strong>Controls</strong>
            <br />
            1. Click <strong>1, 2, or 3</strong> collinear marbles of your color to select them.
            <br />
            2. Click a highlighted destination pit or push arrow to execute the move.
            <br />
            3. Push <strong>6 opponent marbles</strong> off the edge to win (2v1, 3v1, or 3v2).
          </div>
        </div>
      )}

      <div className="sidebar-footer">
        <div className="footer-btn-row">
          <button type="button" className="btn-secondary" onClick={onFlip}>
            Flip
          </button>
          <button
            type="button"
            className="btn-secondary"
            disabled={isOver || busy}
            onClick={handleDrawClick}
          >
            {confirmDraw ? 'Confirm Draw?' : 'Offer Draw'}
          </button>
          <button
            type="button"
            className="btn-danger"
            disabled={isOver || busy}
            onClick={() => {
              setConfirmDraw(false);
              onResign();
            }}
          >
            Resign
          </button>
        </div>
      </div>
    </aside>
  );
}
