import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SearchCancelledError } from './ai/aiClient';
import { AccountDialog } from './components/account/AccountDialog';
import { UsernameDialog } from './components/account/UsernameDialog';
import { LeftRail } from './components/layout/LeftRail';
import { HistoryPage } from './pages/HistoryPage';
import { PlayPage } from './pages/PlayPage';
import { RankingsPage } from './pages/RankingsPage';
import { RoomLobbyPage } from './pages/RoomLobbyPage';
import { SetupPage } from './pages/SetupPage';
import { AccountClient, type PlayerProfile } from './realtime/accountClient';
import { extractRoomCodeFromPath } from './realtime/playerIdentity';
import { HubCallError, SignalRTransport } from './realtime/signalrClient';
import { LocalAiSession } from './session/LocalAiSession';
import { ApiError, LocalPassAndPlaySession } from './session/LocalPassAndPlaySession';
import { getPlayerColorInRoom, OnlineSession, toGameSnapshot } from './session/OnlineSession';
import type {
  AiDifficulty,
  ConnectionState,
  CreateDevGameRequest,
  CreateRoomRequest,
  GameMode,
  GameSnapshotDto,
  LegalMoveDto,
  OnlineRoomSnapshot,
  PlayerColor,
  WasmEngineInfo,
} from './types/game';
import type { QueueMode, QueueStatus } from './types/matchmaking';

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
    // Strip SignalR's "An unexpected error occurred invoking '...' on the server. HubException: " prefix
    const hubIdx = err.message.indexOf('HubException:');
    if (hubIdx !== -1) {
      return err.message.slice(hubIdx + 'HubException:'.length).trim();
    }
    return err.message;
  }
  return 'An unexpected error occurred.';
}

const LAST_ROOM_KEY = 'abalone-last-room';
const LAST_QUEUE_KEY = 'abalone-last-queue';
const ROOM_CANCELLED_NOTICE = 'The private room was cancelled.';
const ROOM_CANCELLED_NOTICE_MS = 5_000;

function getLastRoomCode(): string | null {
  try {
    return window.localStorage.getItem(LAST_ROOM_KEY);
  } catch {
    return null;
  }
}

function setLastRoomCode(roomCode: string | null) {
  try {
    if (roomCode) {
      window.localStorage.setItem(LAST_ROOM_KEY, roomCode);
    } else {
      window.localStorage.removeItem(LAST_ROOM_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function updateBrowserPath(path: string) {
  if (window.location.pathname !== path) {
    window.history.replaceState(null, '', path);
  }
}

function readQueue(): QueueMode | null {
  try {
    const value = window.localStorage.getItem(LAST_QUEUE_KEY);
    return value === 'ranked' || value === 'unranked' ? value : null;
  } catch { return null; }
}

function rememberQueue(mode: QueueMode | null) {
  try {
    if (mode) window.localStorage.setItem(LAST_QUEUE_KEY, mode);
    else window.localStorage.removeItem(LAST_QUEUE_KEY);
  } catch { /* Storage can be blocked by the browser. */ }
}

export default function App() {
  const account = useMemo(() => new AccountClient(), []);
  const aiSession = useMemo(() => new LocalAiSession(), []);
  const passAndPlaySession = useMemo(() => new LocalPassAndPlaySession(), []);
  const onlineSessionRef = useRef<OnlineSession | null>(null);
  const onlineRoomRef = useRef<OnlineRoomSnapshot | null>(null);
  const queueRequest = useRef(0);
  const [queueMode, setQueueMode] = useState<QueueMode | null>(readQueue);
  const [usernameRequest, setUsernameRequest] = useState<string | null>(null);
  const priorProfile = useRef<PlayerProfile | null>(null);
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [sessionRevision, setSessionRevision] = useState(0);
  const [section, setSection] = useState<'play' | 'history' | 'leaderboard'>('play');
  const [accountDialog, setAccountDialog] = useState<'account' | 'history' | 'ranked' | null>(null);
  const playerId = profile?.playerId ?? '';

  const [railExpanded, setRailExpanded] = useState(true);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return window.localStorage.getItem('abalone-theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [engineInfo, setEngineInfo] = useState<WasmEngineInfo | null>(null);
  const [activeMode, setActiveMode] = useState<GameMode>(() =>
    extractRoomCodeFromPath(window.location.pathname) || readQueue() ? 'online' : 'local_ai',
  );
  const [initialRoomCode, setInitialRoomCode] = useState<string>(
    () => extractRoomCodeFromPath(window.location.pathname) ?? '',
  );
  const [lastConfig, setLastConfig] = useState<CreateDevGameRequest>(DEFAULT_CONFIG);
  const [snapshot, setSnapshot] = useState<GameSnapshotDto | null>(null);
  const [onlineRoom, setOnlineRoom] = useState<OnlineRoomSnapshot | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('disconnected');
  const [lastMove, setLastMove] = useState<LegalMoveDto | null>(null);
  const [humanSide, setHumanSide] = useState<PlayerColor>('black');
  const [aiDifficulty, setAiDifficulty] = useState<AiDifficulty>('hard');
  const [busy, setBusy] = useState(false);
  const [aiThinking, setAiThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const aiTurnRequestedRef = useRef<string | null>(null);
  const prevOnlineLegalMovesRef = useRef<readonly LegalMoveDto[]>([]);
  const prevOnlineGameIdRef = useRef<string | null>(null);
  const prevOnlineMoveCountRef = useRef<number>(0);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem('abalone-theme', theme);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }, [theme]);

  useEffect(() => {
    const unsubscribe = account.subscribe((current) => {
      const old = priorProfile.current;
      priorProfile.current = current;
      setProfile(current);
      if (old && old.playerId !== current?.playerId) {
        onlineRoomRef.current = null;
        queueRequest.current++;
        rememberQueue(null);
        setQueueMode(null);
        setOnlineRoom(null);
        setInitialRoomCode('');
        setSection('play');
        setBusy(false);
        prevOnlineLegalMovesRef.current = [];
        prevOnlineGameIdRef.current = null;
        prevOnlineMoveCountRef.current = 0;
        setLastRoomCode(null);
        if (extractRoomCodeFromPath(window.location.pathname)) updateBrowserPath('/');
        setSessionRevision((revision) => revision + 1);
      } else if (old?.isGuest && current?.isGuest === false) {
        // The current connection still carries the guest claims. Reconnect with account claims.
        setSessionRevision((revision) => revision + 1);
      }
    });
    void account.resumeKnownSession().catch(() => {});
    return unsubscribe;
  }, [account]);

  // Create, subscribe, auto-reconnect (/room/:code), and dispose OnlineSession safely under React StrictMode
  useEffect(() => {
    const session = new OnlineSession(new SignalRTransport(() => account.hubToken()));
    onlineSessionRef.current = session;
    let cancelled = false;
    let cancellationNoticeTimer: number | undefined;

    const unsubSnapshot = session.subscribe((room) => {
      if (cancelled) return;
      onlineRoomRef.current = room.phase === 'cancelled' ? null : room;
      if (room.phase === 'cancelled') {
        setOnlineRoom(null);
        setLastMove(null);
        prevOnlineLegalMovesRef.current = [];
        prevOnlineGameIdRef.current = null;
        prevOnlineMoveCountRef.current = 0;
        updateBrowserPath('/');
        setLastRoomCode(null);
        if (room.matchMode && room.matchMode !== 'private') return;
        setError(ROOM_CANCELLED_NOTICE);
        window.clearTimeout(cancellationNoticeTimer);
        cancellationNoticeTimer = window.setTimeout(() => {
          setError((current) => (current === ROOM_CANCELLED_NOTICE ? null : current));
        }, ROOM_CANCELLED_NOTICE_MS);
        return;
      }

      if (prevOnlineGameIdRef.current !== room.gameId || room.moves.length === 0) {
        setLastMove(null);
      } else if (room.moves.length > prevOnlineMoveCountRef.current) {
        const latest = room.moves[room.moves.length - 1];
        if (latest.kind === 'pass') {
          setLastMove(null);
        } else {
          const matched = prevOnlineLegalMovesRef.current.find(
            (m) => m.notation === latest.notation,
          );
          if (matched) {
            setLastMove(matched);
          }
        }
      }

      prevOnlineGameIdRef.current = room.gameId;
      prevOnlineMoveCountRef.current = room.moves.length;
      prevOnlineLegalMovesRef.current = room.legalMoves;

      setActiveMode('online');
      if (room.matchMode && room.matchMode !== 'private' && room.phase !== 'matching') {
        setQueueMode(null);
        rememberQueue(null);
      }
      setOnlineRoom(room);
      setInitialRoomCode(room.roomCode);
      setLastRoomCode(room.roomCode);
      updateBrowserPath(`/room/${room.roomCode}`);
    });

    const unsubState = session.onConnectionStateChange((state) => {
      if (!cancelled) {
        setConnectionState(state);
      }
    });

    let syncTimer: number | null = null;
    const code = extractRoomCodeFromPath(window.location.pathname);
    if (code && getLastRoomCode() === code) {
      setBusy(true);
      syncTimer = window.setTimeout(() => {
        if (cancelled) return;
        session
          .syncRoom(code)
          .then(() => {
            if (!cancelled) {
              setError(null);
            }
          })
          .catch(() => {
            if (!cancelled) {
              setLastRoomCode(null);
              setActiveMode('online');
              setInitialRoomCode(code);
            }
          })
          .finally(() => {
            if (!cancelled) {
              setBusy(false);
            }
          });
      }, 0);
    } else if (code) {
      setActiveMode('online');
      setInitialRoomCode(code);
    }

    return () => {
      cancelled = true;
      window.clearTimeout(cancellationNoticeTimer);
      if (syncTimer !== null) {
        window.clearTimeout(syncTimer);
      }
      unsubSnapshot();
      unsubState();
      if (onlineSessionRef.current === session) {
        onlineSessionRef.current = null;
      }
      void session.dispose();
    };
  }, [account, sessionRevision]);

  const applyQueueStatus = useCallback(async (session: OnlineSession, status: QueueStatus) => {
    if (onlineSessionRef.current !== session) return;
    const prior = onlineRoomRef.current;
    if (prior?.phase === 'matching' && (status.state !== 'assigned' || status.gameId !== prior.gameId)) {
      onlineRoomRef.current = null;
      setOnlineRoom(null);
      setInitialRoomCode('');
      setLastRoomCode(null);
      updateBrowserPath('/');
      await session.leaveRoom(prior.roomCode).catch(() => {});
    }

    const nextMode = status.state === 'idle' ? null : status.mode;
    setQueueMode(nextMode);
    rememberQueue(nextMode);
    if (status.state !== 'idle') setActiveMode('online');
    if (status.state === 'assigned') {
      setSection('play');
      if (prior?.phase === 'playing' && prior.gameId === status.gameId) {
        setQueueMode(null);
        rememberQueue(null);
      } else {
        await session.syncRoom(status.roomCode);
      }
    }
  }, []);

  const trackingQueue = queueMode !== null || onlineRoom?.phase === 'matching';
  useEffect(() => {
    const session = onlineSessionRef.current;
    if (!session || !trackingQueue) return;
    let active = true;
    let polling = false;
    const refresh = async () => {
      if (!active || polling) return;
      polling = true;
      const request = queueRequest.current;
      try {
        const status = await session.getQueueStatus();
        if (active && request === queueRequest.current) await applyQueueStatus(session, status);
      } catch {
        // The next poll can restore an assignment after the connection returns.
      } finally { polling = false; }
    };
    const unsubscribe = session.onQueueChanged(() => { void refresh(); });
    const timer = window.setInterval(() => { void refresh(); }, 1500);
    void refresh();
    return () => { active = false; unsubscribe(); window.clearInterval(timer); };
  }, [applyQueueStatus, sessionRevision, trackingQueue]);

  const handleJoinQueue = useCallback(async (mode: QueueMode, displayName: string) => {
    if (mode === 'ranked' && priorProfile.current?.isGuest !== false) {
      setAccountDialog('ranked');
      return;
    }
    const session = onlineSessionRef.current;
    if (!session) return;
    const request = ++queueRequest.current;
    rememberQueue(mode);
    setBusy(true);
    setError(null);
    try {
      const status = await session.joinQueue(mode, displayName);
      if (request === queueRequest.current) await applyQueueStatus(session, status);
    } catch (failure) {
      if (failure instanceof HubCallError && failure.code === 'username_required') {
        rememberQueue(null);
        setUsernameRequest(displayName);
      } else {
        setError(formatError(failure));
      }
    } finally { setBusy(false); }
  }, [applyQueueStatus]);

  const handleCancelQueue = useCallback(async () => {
    const session = onlineSessionRef.current;
    if (!session) return;
    ++queueRequest.current;
    setBusy(true);
    setError(null);
    try { await applyQueueStatus(session, await session.cancelQueue()); }
    catch (failure) { setError(formatError(failure)); }
    finally { setBusy(false); }
  }, [applyQueueStatus]);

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

  const activeLocalSession = activeMode === 'local_ai' ? aiSession : passAndPlaySession;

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
        if (onlineRoom && onlineSessionRef.current) {
          await onlineSessionRef.current.leaveRoom(onlineRoom.roomCode).catch(() => {});
          setOnlineRoom(null);
          updateBrowserPath('/');
        }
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
    [aiSession, onlineRoom, passAndPlaySession],
  );

  const handleCreateOnlineRoom = useCallback(
    async (request: CreateRoomRequest) => {
      const session = onlineSessionRef.current;
      if (!session) return;
      aiSession.cancelAiSearch();
      setAiThinking(false);
      aiTurnRequestedRef.current = null;
      setSnapshot(null);
      setLastMove(null);
      setBusy(true);
      setError(null);
      try {
        await session.createRoom(request);
      } catch (err) {
        setError(formatError(err));
      } finally {
        setBusy(false);
      }
    },
    [aiSession],
  );

  const handleJoinOnlineRoom = useCallback(
    async (roomCode: string, displayName: string) => {
      const session = onlineSessionRef.current;
      if (!session) return;
      aiSession.cancelAiSearch();
      setAiThinking(false);
      aiTurnRequestedRef.current = null;
      setSnapshot(null);
      setLastMove(null);
      setBusy(true);
      setError(null);
      try {
        await session.joinRoom(roomCode, displayName);
      } catch (err) {
        setError(formatError(err));
      } finally {
        setBusy(false);
      }
    },
    [aiSession],
  );

  const handleSubmitMove = useCallback(
    async (move: LegalMoveDto) => {
      if (activeMode === 'online') {
        const session = onlineSessionRef.current;
        if (!onlineRoom || !session) return;
        setBusy(true);
        setError(null);
        try {
          setLastMove(move);
          await session.submitMove(
            onlineRoom.roomCode,
            move.notation,
            onlineRoom.board.turnNumber,
          );
        } catch (err) {
          setError(formatError(err));
        } finally {
          setBusy(false);
        }
        return;
      }

      if (!snapshot) return;
      setBusy(true);
      setError(null);
      try {
        const updated = await activeLocalSession.submitMove(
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
    [activeLocalSession, activeMode, onlineRoom, snapshot],
  );

  const handleSyncTimeout = useCallback(async () => {
    if (activeMode === 'online' || !snapshot) return;
    try {
      const updated = await activeLocalSession.getGame(snapshot.gameId);
      const latestMove = updated.moves[updated.moves.length - 1];
      if (latestMove?.kind === 'pass') {
        setLastMove(null);
      }
      setSnapshot(updated);
    } catch {
      // Ignore transient sync errors
    }
  }, [activeLocalSession, activeMode, snapshot]);

  const handleResign = useCallback(async () => {
    if (activeMode === 'online') {
      const session = onlineSessionRef.current;
      if (!onlineRoom || !session) return;
      setBusy(true);
      setError(null);
      try {
        await session.resign(onlineRoom.roomCode);
      } catch (err) {
        setError(formatError(err));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!snapshot) return;
    setBusy(true);
    setError(null);
    try {
      const resigningPlayer = activeMode === 'local_ai' ? humanSide : snapshot.board.sideToMove;
      const updated = await activeLocalSession.resign(snapshot.gameId, resigningPlayer);
      setAiThinking(false);
      setSnapshot(updated);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }, [activeLocalSession, activeMode, humanSide, onlineRoom, snapshot]);

  const handleOfferDraw = useCallback(async () => {
    if (activeMode === 'online') {
      const session = onlineSessionRef.current;
      if (!onlineRoom || !session) return;
      setBusy(true);
      setError(null);
      try {
        await session.offerDraw(onlineRoom.roomCode);
      } catch (err) {
        setError(formatError(err));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!snapshot) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await activeLocalSession.agreeDraw(snapshot.gameId);
      setAiThinking(false);
      setSnapshot(updated);
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }, [activeLocalSession, activeMode, onlineRoom, snapshot]);

  const handleRespondDraw = useCallback(
    async (accept: boolean) => {
      const session = onlineSessionRef.current;
      if (!onlineRoom || !session) return;
      setBusy(true);
      setError(null);
      try {
        await session.respondDraw(onlineRoom.roomCode, accept);
      } catch (err) {
        setError(formatError(err));
      } finally {
        setBusy(false);
      }
    },
    [onlineRoom],
  );

  const handleCancelRoom = useCallback(async () => {
    const session = onlineSessionRef.current;
    if (!onlineRoom || !session) return;
    setBusy(true);
    setError(null);
    try {
      await session.cancelRoom(onlineRoom.roomCode);
      setOnlineRoom(null);
      setInitialRoomCode('');
      setLastRoomCode(null);
      updateBrowserPath('/');
    } catch (err) {
      setError(formatError(err));
    } finally {
      setBusy(false);
    }
  }, [onlineRoom]);

  const handleRematch = useCallback(async () => {
    if (activeMode === 'online') {
      const session = onlineSessionRef.current;
      if (!onlineRoom || !session) return;
      if (onlineRoom.matchMode === 'ranked') {
        const name = onlineRoom.blackSeat?.playerId === playerId ? onlineRoom.blackSeat.displayName : onlineRoom.whiteSeat?.displayName;
        onlineRoomRef.current = null;
        setOnlineRoom(null);
        setInitialRoomCode('');
        setLastRoomCode(null);
        updateBrowserPath('/');
        await session.leaveRoom(onlineRoom.roomCode).catch(() => {});
        await handleJoinQueue('ranked', name ?? 'Player');
        return;
      }
      setBusy(true);
      setError(null);
      try {
        await session.requestRematch(onlineRoom.roomCode);
      } catch (err) {
        setError(formatError(err));
      } finally {
        setBusy(false);
      }
      return;
    }

    void handleStartGame(activeMode, lastConfig);
  }, [activeMode, handleJoinQueue, handleStartGame, lastConfig, onlineRoom, playerId]);

  const handleNewGame = useCallback(() => {
    aiSession.cancelAiSearch();
    setAiThinking(false);
    aiTurnRequestedRef.current = null;
    if (onlineRoom) {
      onlineRoomRef.current = null;
      void onlineSessionRef.current?.leaveRoom(onlineRoom.roomCode).catch(() => {});
      setOnlineRoom(null);
      prevOnlineLegalMovesRef.current = [];
      prevOnlineGameIdRef.current = null;
      prevOnlineMoveCountRef.current = 0;
      setInitialRoomCode('');
      setLastRoomCode(null);
      updateBrowserPath('/');
    }
    setSnapshot(null);
    setLastMove(null);
    setError(null);
  }, [aiSession, onlineRoom]);

  const onlineGameSnapshot = useMemo(
    () => (onlineRoom ? toGameSnapshot(onlineRoom) : null),
    [onlineRoom],
  );
  const myOnlineColor = useMemo(
    () => (onlineRoom ? getPlayerColorInRoom(onlineRoom, playerId) : null),
    [onlineRoom, playerId],
  );

  const showLobby = activeMode === 'online' && onlineRoom?.phase === 'waiting';
  const showOnlinePlay =
    activeMode === 'online' &&
    onlineRoom !== null &&
    onlineGameSnapshot !== null &&
    (onlineRoom.phase === 'playing' || onlineRoom.phase === 'finished');

  return (
    <div className="app-shell">
      <LeftRail
        expanded={railExpanded}
        onToggleExpand={() => setRailExpanded((v) => !v)}
        activeSection={section}
        onNavigateHome={() => section !== 'play' ? setSection('play') : !trackingQueue && handleNewGame()}
        onNavigateHistory={() => profile?.isGuest === false ? setSection('history') : setAccountDialog('history')}
        onNavigateRankings={() => setSection('leaderboard')}
        accountSignedIn={profile?.isGuest === false}
        onAccount={() => setAccountDialog('account')}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
      />

      {accountDialog && (
        <AccountDialog account={account} profile={profile} forHistory={accountDialog === 'history'} forRanked={accountDialog === 'ranked'}
          onClose={() => setAccountDialog(null)} onSignedIn={() => {
            if (accountDialog === 'history') setSection('history');
            setAccountDialog(null);
          }} />
      )}

      {usernameRequest !== null && (
        <UsernameDialog account={account} onClose={() => setUsernameRequest(null)} onChosen={() => {
          setUsernameRequest(null);
          void handleJoinQueue('ranked', usernameRequest);
        }} />
      )}

      {section === 'leaderboard' ? <RankingsPage /> : section === 'history' && profile?.isGuest === false ? (
        <HistoryPage account={account} key={profile.playerId} />
      ) : trackingQueue ? (
        <main className="history-view matchmaking-view" aria-labelledby="matchmaking-title">
          <h1 id="matchmaking-title">{onlineRoom?.phase === 'matching' ? 'Match found' : `Finding ${queueMode === 'ranked' ? 'a ranked' : 'an unranked'} match`}</h1>
          <p role="status">{onlineRoom?.phase === 'matching' ? 'Waiting for both players to join.'
            : connectionState === 'connected' ? 'Searching for an opponent…' : 'Connecting to matchmaking…'}</p>
          {error && <p className="error-banner" role="alert">{error}</p>}
          {onlineRoom?.phase !== 'matching' && <button type="button" className="btn-secondary"
            disabled={busy} onClick={() => void handleCancelQueue()}>Cancel search</button>}
        </main>
      ) : showLobby && onlineRoom ? (
        <RoomLobbyPage
          room={onlineRoom}
          playerId={playerId}
          connectionState={connectionState}
          busy={busy}
          error={error}
          onCancelRoom={handleCancelRoom}
          onLeaveRoom={handleNewGame}
        />
      ) : showOnlinePlay && onlineRoom && onlineGameSnapshot ? (
        <PlayPage
          mode="online"
          snapshot={onlineGameSnapshot}
          lastMove={lastMove}
          humanSide={myOnlineColor ?? 'black'}
          aiDifficulty={aiDifficulty}
          aiThinking={false}
          engineInfo={engineInfo}
          busy={busy}
          error={error}
          onlineRoom={onlineRoom}
          playerId={playerId}
          connectionState={connectionState}
          onSubmitMove={handleSubmitMove}
          onSyncTimeout={handleSyncTimeout}
          onResign={handleResign}
          onOfferDraw={handleOfferDraw}
          onRespondDraw={handleRespondDraw}
          onRematch={handleRematch}
          onNewGame={handleNewGame}
        />
      ) : snapshot ? (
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
          initialRoomCode={initialRoomCode}
          engineInfo={engineInfo}
          busy={busy}
          error={error}
          onStartGame={handleStartGame}
          onCreateOnlineRoom={handleCreateOnlineRoom}
          onJoinOnlineRoom={handleJoinOnlineRoom}
          onJoinQueue={handleJoinQueue}
        />
      )}
    </div>
  );
}
