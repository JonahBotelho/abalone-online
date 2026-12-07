import { useMemo, useState } from 'react';
import { Bot, Globe, Play, Users } from 'lucide-react';
import { getOpeningBoardDto } from '../ai/wasmProtocol';
import { HexBoard } from '../components/board/HexBoard';
import type {
  AiDifficulty,
  BoardType,
  CreateDevGameRequest,
  GameMode,
  HumanSidePreference,
  WasmEngineInfo,
} from '../types/game';

interface SetupPageProps {
  initialMode: GameMode;
  initialConfig: CreateDevGameRequest;
  engineInfo: WasmEngineInfo | null;
  busy: boolean;
  error: string | null;
  onStartGame: (mode: GameMode, config: CreateDevGameRequest) => void;
}

const BOARD_OPTIONS: { id: BoardType; label: string; description: string }[] = [
  { id: 'standard', label: 'Standard', description: 'Classic opposing rows' },
  { id: 'belgian_daisy', label: 'Belgian Daisy', description: 'Tournament symmetrical' },
  { id: 'german_daisy', label: 'German Daisy', description: 'Offset 7-marble clusters' },
];

const DIFFICULTY_OPTIONS: { id: AiDifficulty; label: string }[] = [
  { id: 'easy', label: 'Easy' },
  { id: 'medium', label: 'Medium' },
  { id: 'hard', label: 'Hard' },
  { id: 'master', label: 'Master' },
];

const SIDE_OPTIONS: { id: HumanSidePreference; label: string; dot?: 'black' | 'white' }[] = [
  { id: 'black', label: 'Black', dot: 'black' },
  { id: 'random', label: 'Random' },
  { id: 'white', label: 'White', dot: 'white' },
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

const MOVE_LIMIT_OPTIONS: { label: string; limit: number | null }[] = [
  { label: '50', limit: 50 },
  { label: '100', limit: 100 },
  { label: '250', limit: 250 },
  { label: '∞', limit: null },
];

const INCREMENT_OPTIONS: number[] = [0, 3, 5, 10];

export function SetupPage({
  initialMode,
  initialConfig,
  engineInfo,
  busy,
  error,
  onStartGame,
}: SetupPageProps) {
  const [mode, setMode] = useState<GameMode>(initialMode);
  const [boardType, setBoardType] = useState<BoardType>(initialConfig.boardType ?? 'standard');
  const [aiDifficulty, setAiDifficulty] = useState<AiDifficulty>(
    initialConfig.aiDifficulty ?? 'hard',
  );
  const [humanSide, setHumanSide] = useState<HumanSidePreference>(
    initialConfig.humanSide ?? 'black',
  );
  const [timePerPlayerSeconds, setTimePerPlayerSeconds] = useState<number | null>(
    initialConfig.timePerPlayerSeconds ?? 300,
  );
  const [moveTimeSeconds, setMoveTimeSeconds] = useState<number | null>(
    initialConfig.moveTimeSeconds ?? null,
  );
  const [incrementSeconds, setIncrementSeconds] = useState<number>(
    initialConfig.incrementSeconds ?? 3,
  );
  const [moveLimit, setMoveLimit] = useState<number | null>(initialConfig.moveLimit ?? null);

  const previewBoard = useMemo(() => getOpeningBoardDto(boardType), [boardType]);
  const activeBoardMeta =
    BOARD_OPTIONS.find((opt) => opt.id === boardType) ?? BOARD_OPTIONS[0];

  const engineBadge =
    mode === 'local_pass_and_play'
      ? 'Pass & Play'
      : engineInfo
        ? engineInfo.mode === 'mt'
          ? `Sumito-Q · WASM MT (${engineInfo.maxThreads}T)`
          : 'Sumito-Q · WASM ST'
        : 'Sumito-Q · WASM';

  function handleStart() {
    onStartGame(mode, {
      boardType,
      timePerPlayerSeconds,
      moveTimeSeconds,
      incrementSeconds: timePerPlayerSeconds === null ? 0 : incrementSeconds,
      moveLimit,
      enableThreefoldRepetition: true,
      ...(mode === 'local_ai' ? { aiDifficulty, humanSide } : {}),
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
            <button
              type="button"
              className={`mode-card${mode === 'local_ai' ? ' selected' : ''}`}
              aria-pressed={mode === 'local_ai'}
              onClick={() => setMode('local_ai')}
            >
              {mode === 'local_ai' && (
                <span className="mode-check" aria-hidden="true">
                  ✓
                </span>
              )}
              <span className="mode-icon" aria-hidden="true">
                <Bot size={20} strokeWidth={1.9} />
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

            <button
              type="button"
              className={`mode-card${mode === 'local_pass_and_play' ? ' selected' : ''}`}
              aria-pressed={mode === 'local_pass_and_play'}
              onClick={() => setMode('local_pass_and_play')}
            >
              {mode === 'local_pass_and_play' && (
                <span className="mode-check" aria-hidden="true">
                  ✓
                </span>
              )}
              <span className="mode-icon" aria-hidden="true">
                <Users size={20} strokeWidth={1.9} />
              </span>
              <div>
                <div className="mode-title">Same Computer</div>
                <div className="mode-sub">Two players sharing one screen (pass &amp; play)</div>
              </div>
            </button>
          </section>
        </div>

        <div className="board-wrapper">
          <HexBoard
            board={previewBoard}
            flipped={mode === 'local_ai' && humanSide === 'white'}
            interactive={false}
            preview
          />
          <div className="preview-caption">
            <span className="preview-pill">Board Preview: {activeBoardMeta.label}</span>
            <span>Black moves first · First to eject 6 marbles wins</span>
          </div>
        </div>
      </main>

      <aside className="right-sidebar" aria-label="Match settings">
        <div className="sidebar-header">
          <h2>Match Settings</h2>
          <span
            className="pill-badge"
            title={engineInfo?.fallbackReason ?? undefined}
            data-wasm-mode={mode === 'local_ai' ? (engineInfo?.mode ?? 'loading') : 'api'}
          >
            {engineBadge}
          </span>
        </div>

        <div className="settings-body">
          {mode === 'local_ai' && (
            <>
              <div>
                <div className="field-label">
                  <span>Bot Difficulty</span>
                  <span className="field-hint">Sumito-Q AI</span>
                </div>
                <div className="seg seg-4">
                  {DIFFICULTY_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`seg-item${aiDifficulty === opt.id ? ' active' : ''}`}
                      onClick={() => setAiDifficulty(opt.id)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="field-label">
                  <span>Play As</span>
                  <span className="field-hint">Black moves first</span>
                </div>
                <div className="seg seg-3">
                  {SIDE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`seg-item${humanSide === opt.id ? ' active' : ''}`}
                      onClick={() => setHumanSide(opt.id)}
                    >
                      {opt.dot && <span className={`move-dot ${opt.dot}`} />}
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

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
              <span className="field-hint">
                {moveLimit === null ? 'No turn limit' : 'Most captures wins if reached'}
              </span>
            </div>
            <div className="seg seg-4">
              {MOVE_LIMIT_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className={`seg-item${moveLimit === opt.limit ? ' active' : ''}`}
                  onClick={() => setMoveLimit(opt.limit)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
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
