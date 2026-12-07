import { useCallback, useEffect, useMemo, useState } from 'react';
import { LeftRail } from './components/layout/LeftRail';
import { PlayPage } from './pages/PlayPage';
import { SetupPage } from './pages/SetupPage';
import { ApiError, LocalPassAndPlaySession } from './session/LocalPassAndPlaySession';
import type { CreateDevGameRequest, GameSnapshotDto, LegalMoveDto } from './types/game';

const DEFAULT_CONFIG: CreateDevGameRequest = {
  boardType: 'standard',
  timePerPlayerSeconds: 300,
  incrementSeconds: 3,
  moveLimit: null,
  enableThreefoldRepetition: true,
  moveTimeSeconds: null,
};

function formatError(err: unknown): string {
  if (err instanceof ApiError) {
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Could not reach the Abalone Engine API.';
}

export default function App() {
  const session = useMemo(() => new LocalPassAndPlaySession(), []);
  const [railExpanded, setRailExpanded] = useState(true);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return window.localStorage.getItem('abalone-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);
  const [lastConfig, setLastConfig] = useState<CreateDevGameRequest>(DEFAULT_CONFIG);
  const [snapshot, setSnapshot] = useState<GameSnapshotDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem('abalone-theme', theme);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    session.checkHealth().then((ok) => {
      if (!cancelled) {
        setApiOnline(ok);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [session]);

  const handleStartGame = useCallback(
    async (config: CreateDevGameRequest) => {
      setBusy(true);
      setError(null);
      try {
        const created = await session.createGame(config);
        setLastConfig(config);
        setSnapshot(created);
        setApiOnline(true);
      } catch (err) {
        setError(formatError(err));
      } finally {
        setBusy(false);
      }
    },
    [session],
  );

  const handleSubmitMove = useCallback(
    async (move: LegalMoveDto) => {
      if (!snapshot) return;
      setBusy(true);
      setError(null);
      try {
        const updated = await session.submitMove(
          snapshot.gameId,
          move.notation,
          snapshot.board.turnNumber,
        );
        setSnapshot(updated);
      } catch (err) {
        setError(formatError(err));
      } finally {
        setBusy(false);
      }
    },
    [session, snapshot],
  );

  const handleSyncTimeout = useCallback(async () => {
    if (!snapshot) return;
    try {
      const updated = await session.getGame(snapshot.gameId);
      setSnapshot(updated);
    } catch {
      // Ignore transient poll errors
    }
  }, [session, snapshot]);

  const handleResign = useCallback(async () => {
    if (!snapshot) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await session.resign(snapshot.gameId, snapshot.board.sideToMove);
      setSnapshot(updated);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }, [session, snapshot]);

  const handleOfferDraw = useCallback(async () => {
    if (!snapshot) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await session.agreeDraw(snapshot.gameId);
      setSnapshot(updated);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }, [session, snapshot]);

  const handleRematch = useCallback(() => {
    void handleStartGame(lastConfig);
  }, [handleStartGame, lastConfig]);

  const handleNewGame = useCallback(() => {
    setSnapshot(null);
    setError(null);
  }, []);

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
          snapshot={snapshot}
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
          session={session}
          initialConfig={lastConfig}
          apiOnline={apiOnline}
          busy={busy}
          error={error}
          onStartGame={handleStartGame}
        />
      )}
    </div>
  );
}
