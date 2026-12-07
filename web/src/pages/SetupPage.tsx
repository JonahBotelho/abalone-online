import { useEffect, useState } from 'react';
import { Bot, Globe, Play, Users } from 'lucide-react';
import { HexBoard } from '../components/board/HexBoard';
import type { GameSession } from '../session/GameSession';
import type { BoardDto, BoardType, CreateDevGameRequest } from '../types/game';

interface SetupPageProps {
  session: GameSession;
  initialConfig: CreateDevGameRequest;
  apiOnline: boolean | null;
  busy: boolean;
  error: string | null;
  onStartGame: (config: CreateDevGameRequest) => void;
}

const BOARD_OPTIONS: { id: BoardType; label: string; description: string }[] = [
  { id: 'standard', label: 'Standard', description: 'Classic opposing rows' },
  { id: 'belgian_daisy', label: 'Belgian Daisy', description: 'Tournament symmetrical' },
  { id: 'german_daisy', label: 'German Daisy', description: 'Offset 7-marble clusters' },
];

const TIME_OPTIONS: { label: string; seconds: number | null }[] = [
  { label: '3m', seconds: 180 },
  { label: '5m', seconds: 300 },
  { label: '10m', seconds: 600 },
  { label: '∞', seconds: null },
];

const MOVE_TIME_OPTIONS: { label: string; seconds: number | null }[] = [
  { label: '10s', seconds: 10 },
  { label: '30s', seconds: 30 },
  { label: '1m', seconds: 60 },
  { label: '∞', seconds: null },
];

const INCREMENT_OPTIONS: number[] = [0, 3, 5, 10];

const EMPTY_BOARD: BoardDto = {
  marbles: {},
  sideToMove: 'black',
  blackCaptured: 0,
  whiteCaptured: 0,
  turnNumber: 0,
};

export function SetupPage({
  session,
  initialConfig,
  apiOnline,
  busy,
  error,
  onStartGame,
}: SetupPageProps) {
  const [boardType, setBoardType] = useState<BoardType>(initialConfig.boardType ?? 'standard');
  const [timePerPlayerSeconds, setTimePerPlayerSeconds] = useState<number | null>(
    initialConfig.timePerPlayerSeconds ?? 300,
  );
  const [moveTimeSeconds, setMoveTimeSeconds] = useState<number | null>(
    initialConfig.moveTimeSeconds ?? null,
  );
  const [incrementSeconds, setIncrementSeconds] = useState<number>(
    initialConfig.incrementSeconds ?? 3,
  );
  const [moveLimitEnabled, setMoveLimitEnabled] = useState<boolean>(
    initialConfig.moveLimit !== null && initialConfig.moveLimit !== undefined,
  );
  const [moveLimitValue, setMoveLimitValue] = useState<number>(initialConfig.moveLimit ?? 100);
  const [previewBoard, setPreviewBoard] = useState<BoardDto>(EMPTY_BOARD);

  useEffect(() => {
    let cancelled = false;
    session
      .getOpeningPreview(boardType)
      .then((res) => {
        if (!cancelled) {
          setPreviewBoard(res.board);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreviewBoard(EMPTY_BOARD);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [session, boardType]);

  const activeBoardMeta =
    BOARD_OPTIONS.find((opt) => opt.id === boardType) ?? BOARD_OPTIONS[0];

  function handleStart() {
    onStartGame({
      boardType,
      timePerPlayerSeconds,
      moveTimeSeconds,
      incrementSeconds: timePerPlayerSeconds === null ? 0 : incrementSeconds,
      moveLimit: moveLimitEnabled ? Math.max(1, Math.min(2000, moveLimitValue || 100)) : null,
      enableThreefoldRepetition: true,
    });
  }

  return (
    <>
      <main className="center-stage">
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
          </div>
        )}

        <div className="setup-top">
          <header className="setup-header">
            <div>
              <h1>Abalone Online</h1>
              <p>Choose a game mode and configure your match to start playing</p>
            </div>
          </header>

          <section className="mode-grid" aria-label="Game modes">
            <button type="button" className="mode-card selected" aria-pressed="true">
              <span className="mode-check" aria-hidden="true">
                ✓
              </span>
              <span className="mode-icon" aria-hidden="true">
                <Users size={20} strokeWidth={1.9} />
              </span>
              <div>
                <div className="mode-title">Same Computer</div>
                <div className="mode-sub">Two players sharing one screen (pass &amp; play)</div>
              </div>
            </button>

            <button
              type="button"
              className="mode-card upcoming"
              disabled
              title="Sumito-Q WASM AI arrives in Stage 2"
            >
              <span className="mode-badge">Stage 2</span>
              <span className="mode-icon" aria-hidden="true">
                <Bot size={20} strokeWidth={1.8} />
              </span>
              <div>
                <div className="mode-title">vs Bot</div>
                <div className="mode-sub">Challenge Sumito-Q AI locally in WebAssembly</div>
              </div>
            </button>

            <button
              type="button"
              className="mode-card upcoming"
              disabled
              title="SignalR multiplayer arrives in Stage 3"
            >
              <span className="mode-badge">Stage 3</span>
              <span className="mode-icon" aria-hidden="true">
                <Globe size={20} strokeWidth={1.8} />
              </span>
              <div>
                <div className="mode-title">Online Player</div>
                <div className="mode-sub">Ranked matchmaking or private invite room</div>
              </div>
            </button>
          </section>
        </div>

        <div className="board-wrapper">
          <HexBoard board={previewBoard} interactive={false} preview />
          <div className="preview-caption">
            <span className="preview-pill">Board Preview: {activeBoardMeta.label}</span>
            <span>Black moves first (bottom) · First to eject 6 marbles wins</span>
          </div>
        </div>
      </main>

      <aside className="right-sidebar" aria-label="Match settings">
        <div className="sidebar-header">
          <h2>Match Settings</h2>
          <span className="pill-badge">Pass &amp; Play</span>
        </div>

        <div className="settings-body">
          <div>
            <div className="field-label">
              <span>Board Type</span>
              <span className="field-hint">Opening formation</span>
            </div>
            <div className="board-options">
              {BOARD_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`board-opt${boardType === opt.id ? ' active' : ''}`}
                  onClick={() => setBoardType(opt.id)}
                >
                  <span>{opt.label}</span>
                  <span className="sub">{opt.description}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="field-label">
              <span>Time per Player</span>
              <span className="field-hint">
                {timePerPlayerSeconds === null ? 'No clock limit' : `+${incrementSeconds}s increment`}
              </span>
            </div>
            <div className="seg seg-4">
              {TIME_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className={`seg-item${timePerPlayerSeconds === opt.seconds ? ' active' : ''}`}
                  onClick={() => setTimePerPlayerSeconds(opt.seconds)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="field-label">
              <span>Move Time</span>
              <span className="field-hint">
                {moveTimeSeconds === null ? 'No per-move limit' : 'Max time per turn'}
              </span>
            </div>
            <div className="seg seg-4">
              {MOVE_TIME_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className={`seg-item${moveTimeSeconds === opt.seconds ? ' active' : ''}`}
                  onClick={() => setMoveTimeSeconds(opt.seconds)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="field-label">
              <span>Turn Increment</span>
              <span className="field-hint">Added per move</span>
            </div>
            <div className="seg seg-4">
              {INCREMENT_OPTIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  disabled={timePerPlayerSeconds === null}
                  className={`seg-item${
                    timePerPlayerSeconds !== null && incrementSeconds === sec ? ' active' : ''
                  }`}
                  onClick={() => setIncrementSeconds(sec)}
                >
                  +{sec}s
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="field-label">
              <span>Move Limit</span>
              <span className="field-hint">Optional</span>
            </div>
            <div className="toggle-row">
              <div>
                <div className="toggle-title">Cap total turns</div>
                <div className="toggle-sub">Most captures wins if reached</div>
              </div>
              <div className="toggle-controls">
                <input
                  type="number"
                  min={1}
                  max={2000}
                  value={moveLimitValue}
                  disabled={!moveLimitEnabled}
                  onChange={(e) => setMoveLimitValue(Number(e.target.value))}
                  className="limit-input"
                  aria-label="Move limit"
                />
                <button
                  type="button"
                  role="switch"
                  aria-checked={moveLimitEnabled}
                  aria-label="Toggle move limit"
                  className={`switch${moveLimitEnabled ? ' on' : ''}`}
                  onClick={() => setMoveLimitEnabled((v) => !v)}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn-primary"
            disabled={busy || apiOnline === false}
            onClick={handleStart}
          >
            <Play size={16} fill="currentColor" />
            {busy ? 'Starting...' : 'Start Game'}
          </button>
        </div>
      </aside>
    </>
  );
}
