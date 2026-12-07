import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SearchCancelledError } from './ai/aiClient';
import { LeftRail } from './components/layout/LeftRail';
import { PlayPage } from './pages/PlayPage';
import { SetupPage } from './pages/SetupPage';
import { LocalAiSession } from './session/LocalAiSession';
import { ApiError, LocalPassAndPlaySession } from './session/LocalPassAndPlaySession';
import type {
  AiDifficulty,
  CreateDevGameRequest,
  GameMode,
  GameSnapshotDto,
  LegalMoveDto,
  PlayerColor,
  WasmEngineInfo,
} from './types/game';

const DEFAULT_CONFIG: CreateDevGameRequest = {
  boardType: 'standard',
  timePerPlayerSeconds: 300,
  incrementSeconds: 3,
  moveLimit: null,
  enableThreefoldRepetition: true,
  moveTimeSeconds: null,
  aiDifficulty: 'hard',
  humanSide: 'black',
};

function formatError(err: unknown): string {
  if (err instanceof ApiError) {
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'An unexpected error occurred.';
}

export default function App() {
  const aiSession = useMemo(() => new LocalAiSession(), []);
  const passAndPlaySession = useMemo(() => new LocalPassAndPlaySession(), []);
  const [railExpanded, setRailExpanded] = useState(true);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return window.localStorage.getItem('abalone-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [engineInfo, setEngineInfo] = useState<WasmEngineInfo | null>(null);
  const [activeMode, setActiveMode] = useState<GameMode>('local_ai');
  const [lastConfig, setLastConfig] = useState<CreateDevGameRequest>(DEFAULT_CONFIG);
  const [snapshot, setSnapshot] = useState<GameSnapshotDto | null>(null);
  const [lastMove, setLastMove] = useState<LegalMoveDto | null>(null);
  const [humanSide, setHumanSide] = useState<PlayerColor>('black');
  const [aiDifficulty, setAiDifficulty] = useState<AiDifficulty>('hard');
  const [busy, setBusy] = useState(false);
  const [aiThinking, setAiThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const aiTurnRequestedRef = useRef<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem('abalone-theme', theme);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }, [theme]);

  // Warm up Sumito-Q WASM worker on load so Setup displays MT/ST mode immediately
  useEffect(() => {
    let cancelled = false;
    aiSession
      .getEngineInfo()
      .then((info) => {
        if (!cancelled) {
          setEngineInfo(info);
        }
      })
      .catch(() => {
        // Worker error will be surfaced if the user starts a bot game
      });
    return () => {
      cancelled = true;
    };
  }, [aiSession]);

  const activeSession = activeMode === 'local_ai' ? aiSession : passAndPlaySession;

  // Automatically trigger Sumito-Q search whenever it is the AI's turn
  useEffect(() => {
    if (
      activeMode !== 'local_ai' ||
      !snapshot ||
      snapshot.status.state !== 'in_progress' ||
      snapshot.board.sideToMove === humanSide
    ) {
      aiTurnRequestedRef.current = null;
      return;
    }

    const turnKey = `${snapshot.gameId}:${snapshot.board.turnNumber}`;
    if (aiTurnRequestedRef.current === turnKey) {
      return;
    }
    aiTurnRequestedRef.current = turnKey;
    setAiThinking(true);
    setError(null);

    let cancelled = false;
    aiSession
      .requestAiMove(snapshot.gameId)
      .then((result) => {
        if (cancelled) return;
        setSnapshot(result.snapshot);
        setLastMove(result.move);
        setAiThinking(false);
      })
      .catch((err) => {
        if (cancelled || err instanceof SearchCancelledError) {
          setAiThinking(false);
          return;
        }
        setError(formatError(err));
        setAiThinking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeMode, aiSession, snapshot, humanSide]);

  const handleStartGame = useCallback(
    async (mode: GameMode, config: CreateDevGameRequest) => {
      aiSession.cancelAiSearch();
      setAiThinking(false);
      aiTurnRequestedRef.current = null;
      setBusy(true);
      setError(null);
      try {
        const targetSession = mode === 'local_ai' ? aiSession : passAndPlaySession;
        const created = await targetSession.createGame(config);
        setActiveMode(mode);
        setLastConfig(config);
        setLastMove(null);
        if (mode === 'local_ai') {
          setHumanSide(aiSession.getHumanSide(created.gameId));
          setAiDifficulty(aiSession.getDifficulty(created.gameId));
          aiSession.getEngineInfo().then(setEngineInfo).catch(() => {});
        }
        setSnapshot(created);
      } catch (err) {
        if (!(err instanceof SearchCancelledError)) {
          setError(formatError(err));
        }
      } finally {
        setBusy(false);
      }
    },
    [aiSession, passAndPlaySession],
  );

  const handleSubmitMove = useCallback(
    async (move: LegalMoveDto) => {
      if (!snapshot) return;
      setBusy(true);
      setError(null);
      try {
        const updated = await activeSession.submitMove(
          snapshot.gameId,
          move.notation,
          snapshot.board.turnNumber,
        );
        setLastMove(move);
        setSnapshot(updated);
      } catch (err) {
        setError(formatError(err));
      } finally {
        setBusy(false);
      }
    },
    [activeSession, snapshot],
  );

  const handleSyncTimeout = useCallback(async () => {
    if (!snapshot) return;
    try {
      const updated = await activeSession.getGame(snapshot.gameId);
      const latestMove = updated.moves[updated.moves.length - 1];
      if (latestMove?.kind === 'pass') {
        setLastMove(null);
      }
      setSnapshot(updated);
    } catch {
      // Ignore transient sync errors
    }
  }, [activeSession, snapshot]);

  const handleResign = useCallback(async () => {
    if (!snapshot) return;
    setBusy(true);
    setError(null);
    try {
      const resigningPlayer = activeMode === 'local_ai' ? humanSide : snapshot.board.sideToMove;
      const updated = await activeSession.resign(snapshot.gameId, resigningPlayer);
      setAiThinking(false);
      setSnapshot(updated);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }, [activeMode, activeSession, humanSide, snapshot]);

  const handleOfferDraw = useCallback(async () => {
    if (!snapshot) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await activeSession.agreeDraw(snapshot.gameId);
      setAiThinking(false);
      setSnapshot(updated);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }, [activeSession, snapshot]);

  const handleRematch = useCallback(() => {
    void handleStartGame(activeMode, lastConfig);
  }, [activeMode, handleStartGame, lastConfig]);

  const handleNewGame = useCallback(() => {
    aiSession.cancelAiSearch();
    setAiThinking(false);
    aiTurnRequestedRef.current = null;
    setSnapshot(null);
    setLastMove(null);
    setError(null);
  }, [aiSession]);

  return (
    <div className="app-shell">
      <LeftRail
        expanded={railExpanded}
        onToggleExpand={() => setRailExpanded((v) => !v)}
        activeSection="play"
        onNavigateHome={handleNewGame}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
      />

      {snapshot ? (
        <PlayPage
          mode={activeMode}
          snapshot={snapshot}
          lastMove={lastMove}
          humanSide={humanSide}
          aiDifficulty={aiDifficulty}
          aiThinking={aiThinking}
          engineInfo={engineInfo}
          busy={busy}
          error={error}
          onSubmitMove={handleSubmitMove}
          onSyncTimeout={handleSyncTimeout}
          onResign={handleResign}
          onOfferDraw={handleOfferDraw}
          onRematch={handleRematch}
          onNewGame={handleNewGame}
        />
      ) : (
        <SetupPage
          initialMode={activeMode}
          initialConfig={lastConfig}
          engineInfo={engineInfo}
          busy={busy}
          error={error}
          onStartGame={handleStartGame}
        />
      )}
    </div>
  );
}
