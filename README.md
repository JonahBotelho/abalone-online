# Abalone Online

A browser-based implementation of the turn-based strategy board game **Abalone**, supporting real-time online multiplayer and offline single-player play against the **Sumito-Q** AI agent.

## Overview

- **Online Multiplayer:** Authoritative C# / ASP.NET Core backend with real-time state synchronization over SignalR, server-enforced turn clocks, private lobbies, matchmaking, and persistent game history.
- **Single-Player vs. AI:** Client-side execution of the **Sumito-Q** engine compiled to WebAssembly (WASM) inside a Web Worker, with automatic multi-threaded (`SharedArrayBuffer`) and single-threaded fallback.
- **Rules Ownership:** `src/Abalone.Engine` is authoritative for online games and sends precomputed legal moves each turn; Sumito-Q WASM handles local legal-move generation and search for single-player games. Both are validated against shared test vectors in `shared/conformance/`.

## Tech Stack

- **Backend:** C#, ASP.NET Core, SignalR, Entity Framework Core, PostgreSQL
- **Frontend:** React, TypeScript, Vite, SVG hex board
- **AI Engine:** Sumito-Q (separate repository publishing versioned `.wasm` release artifacts)
- **Testing:** xUnit, Testcontainers, Vitest, Playwright
- **Deployment:** Render Blueprint (`render.yaml`) — Static Site for `web/` and Docker Web Service for `src/`

## Local Development (Stages 1–5)

- **Stage 1:** Pure C# rules engine (`src/Abalone.Engine`), canonical conformance fixtures (`shared/conformance/`), in-memory pass-and-play dev API (`src/Abalone.Api`), and the interactive React + SVG board UI (`web/`).
- **Stage 2:** Pinned Sumito-Q `v1.1.0` MT/ST WASM artifacts (`web/sumito-q.lock.json` + `web/scripts/fetch-sumito-q.mjs`), dedicated Web Worker with runtime `SharedArrayBuffer` MT/ST selection and thread capping (`web/src/ai/`), offline `LocalAiSession`, and WASM conformance tests (`tests/web/conformance.test.ts`).
- **Stage 3:** Real-time private-room multiplayer (`src/Abalone.Application` + SignalR `GameHub` at `/hubs/game`, per-room `SemaphoreSlim(1, 1)` concurrency locks, `TimeProvider`-backed total/per-move clocks, 60-second disconnect reconnect grace window, mutual draw offers, and automatic color-swap rematches) wired to `OnlineSession` and the Online Setup / Private Room Lobby / Live Match UI in `web/`.
- **Stage 4:** PostgreSQL stores online rooms, completed matches, and an append-only move log. Guests can join and play immediately. Register with email and password to keep the current guest's matches in History and open a replay. Each rematch has its own history entry. Replay access is limited to the accounts that played the match.
- **Stage 5:** Ranked and unranked matchmaking, persistent Elo, player profiles, and public Rankings use the same ASP.NET Core service and PostgreSQL database. Ranked players choose a public username before joining the queue.

### Run Locally

1. Install frontend dependencies and fetch/verify the pinned Sumito-Q WASM bundles (first time or after bumping `web/sumito-q.lock.json`):
   ```powershell
   npm.cmd --prefix web install
   npm.cmd --prefix web run fetch:wasm
   ```
2. Start Docker Desktop and bring up the local PostgreSQL database. The database listens on `127.0.0.1:5432` and keeps its files in a named Docker volume.
   ```powershell
   docker compose up -d --wait
   ```
3. Start the ASP.NET Core backend at `http://localhost:5180`. It applies the EF Core migrations on startup and hosts the REST and SignalR endpoints used by **Online Player** and **Same Computer**.
   ```powershell
   dotnet run --project src/Abalone.Api
   ```
4. Start the Vite dev server (`http://localhost:5173`, with `COOP`/`COEP` headers and `/api` + `/hubs` WebSocket proxy enabled):
   ```powershell
   npm.cmd --prefix web run dev
   ```
   - **vs Bot** mode runs 100% client-side in WebAssembly—no backend server is required.
   - **Online Player** mode lets you create a 6-character private room, share the `/room/{code}` invite link with a second browser/incognito window (or another device), and play live over SignalR. The cancellation notice clears after five seconds.
   - **History** lists your finished online matches when signed in. Register in the same browser session to carry over your guest matches. Two tabs in the same browser profile share one player identity.

### Matchmaking and Rankings

- From **Online Player**, choose **Find unranked match** as a guest or account, or **Find ranked match** while signed in. Both queues use the Standard opening with five minutes per player and three seconds added per move. Private rooms keep their own settings.
- Ranked starts within 100 Elo and adds 100 points to the allowed gap every 15 seconds, with no maximum. The older ticket's wait sets the window. Players keep one queue entry across browser tabs.
- Clocks start when both clients enter the assigned room. If one fails to enter within 30 seconds, the ready player keeps their queue position. Waiting tickets reset when the API restarts. Committed assignments can be recovered until they expire, and started games use the normal reconnect rules.
- Players start at 1,200 Elo with K=32. Completed ranked wins, draws, timeouts, and individual forfeits update ratings once. Private and unranked games, ready-check cancellations, and abandonment without a winner leave ratings unchanged. **Rankings** lists players after their first rated match and uses public usernames and ranked stats.

### Persistence and accounts

- After an API restart, active rooms restore their last saved board, turn, and clocks. Both clocks pause until the two seated players reconnect within a fresh 60-second window. If one player returns, the other forfeits at the deadline. If neither returns, the result is abandonment without a winner.
- The server saves clock progress on match changes and every five seconds during a timed turn. An abrupt shutdown can return time elapsed since the most recent successful save. The API rebuilds the board and repetition counts from the original opening and saved moves, including passes.
- The development connection string is set in `src/Abalone.Api/appsettings.Development.json`. To override it locally, set `ConnectionStrings:Abalone` with `dotnet user-secrets` for `src/Abalone.Api`. The browser sends requests to the API and keeps its session in an HTTP-only cookie. Clearing the cookie loses access to a guest profile unless it has been upgraded to an account.
- Development issues short-lived JWTs with a process-local signing key and restores browser sessions on the same host using ASP.NET Core Data Protection keys. Outside development, set `ConnectionStrings__Abalone` and a stable `Auth__SigningKey` of at least 32 bytes. Preserve the Data Protection key ring across restarts. Stage 4 serves browser sign-in through the same-origin dev proxy.

### Run Tests & Build

```powershell
dotnet test AbaloneOnline.sln -c Release
npm.cmd --prefix web test
npm.cmd --prefix web run build
```

*(On Windows PowerShell with restricted script execution policies, invoke `npm.cmd` rather than `npm`. `npm.cmd --prefix web run build` automatically fetches missing WASM artifacts via `prebuild`.)*

The PostgreSQL integration tests use Testcontainers and apply the migrations to disposable databases. Docker Desktop must be running.

To add a migration, use `dotnet-ef` 10 with the Infrastructure project and API startup project:

```powershell
dotnet ef migrations add MigrationName --project src/Abalone.Infrastructure --startup-project src/Abalone.Api --output-dir Persistence/Migrations -- --environment Development
```

## Planned Repository Layout

```text
abalone-online/
├── .github/
│   └── workflows/
│       └── ci.yml                      # Runs backend, web, conformance, and Playwright E2E tests
├── render.yaml                         # Render Blueprint (Static Site for web/ + Docker Web Service for src/)
├── docker-compose.yml                  # Local Postgres + backend dev stack
├── AbaloneOnline.sln                   # References src/* and tests/src/* (run `dotnet test` from root)
│
├── shared/
│   └── conformance/                    # Shared JSON test vectors (openings, sumitos, ejections, draws)
│       ├── openings.json               # Verified against BOTH C# Engine and Sumito-Q WASM
│       └── edge-cases.json
│
├── src/                                # Modular monolith (compiled into one deployable container)
│   ├── Abalone.Engine/                 # Pure C# rules engine (zero framework dependencies)
│   │   ├── Board/                      # Axial coords (q, r), BoardState, Openings
│   │   ├── Moves/                      # Move types, MoveGenerator, MoveValidator
│   │   ├── Notation/                   # Canonical position/move serialization
│   │   └── GameOutcome.cs              # Win (6 ejections), 3-fold repetition, draw rules
│   │
│   ├── Abalone.Application/            # Use cases & multiplayer orchestration (no EF/SignalR deps)
│   │   ├── Games/                      # GameService, ActiveGameManager (per-game locks), Clocks
│   │   ├── Matchmaking/                # MatchmakingQueue, EloCalculator
│   │   ├── Players/                    # Profiles, stats, game history
│   │   ├── Contracts/                  # DTOs (includes `legalMoves[]` in turn snapshots), Hub contracts
│   │   └── Abstractions/               # Repository, notifier, and clock interfaces
│   │
│   ├── Abalone.Infrastructure/         # External systems & persistence
│   │   ├── Persistence/
│   │   │   ├── AbaloneDbContext.cs
│   │   │   ├── Entities/               # GameEntity, GameMoveEntity, PlayerEntity, RatingHistory
│   │   │   ├── Migrations/
│   │   │   └── Repositories/
│   │   └── Auth/                       # ASP.NET Core Identity, JWT/Guest tokens, redirect OAuth
│   │
│   └── Abalone.Api/                    # Single ASP.NET Core deployable host
│       ├── Dockerfile                  # Builds all 4 backend projects into one slim image
│       ├── Endpoints/                  # Minimal APIs (Auth, Games, Replays, Leaderboard, Health)
│       ├── Hubs/                       # GameHub (SignalR), ConnectionTracker, SignalRNotifier
│       ├── BackgroundServices/         # MatchmakingWorker, TurnTimeoutWorker, CleanupWorker
│       ├── Middleware/                 # Global error handling, rate limiting
│       └── Program.cs                  # DI wiring, CORS, SignalR, OpenAPI, Workstation GC config
│
├── web/                                # React + TypeScript + Vite (deployed as Render Static Site)
│   ├── public/
│   │   └── wasm/                       # Pinned Sumito-Q artifacts (sumito-q-st.wasm & sumito-q-mt.wasm)
│   ├── scripts/
│   │   └── fetch-sumito-q.mjs          # Downloads & verifies pinned Sumito-Q release (unless npm pkg)
│   ├── src/
│   │   ├── board/                      # UI-only geometry (NO game rules)
│   │   │   ├── hexMath.ts              # Axial (q, r) <-> SVG (x, y) layout math
│   │   │   └── selection.ts            # Filters precomputed `legalMoves[]` for selected 1–3 marbles
│   │   ├── ai/
│   │   │   ├── sumito.worker.ts        # Web Worker wrapping Sumito-Q (`legalMoves`, `applyMove`, `search`)
│   │   │   └── aiClient.ts             # Runtime mt/st feature detection, thread capping, cancellation
│   │   ├── realtime/
│   │   │   ├── signalrClient.ts        # SignalR connection, auto-reconnect, Render wake-up handling
│   │   │   └── apiClient.ts            # Typed REST client + JWT injection
│   │   ├── session/                    # Unified adapter so UI is mode-agnostic
│   │   │   ├── GameSession.ts          # Common interface emitting `{ board, legalMoves, status }`
│   │   │   ├── LocalAiSession.ts       # Backed by aiClient (Sumito-Q WASM)
│   │   │   └── OnlineSession.ts        # Backed by signalrClient (C# server)
│   │   ├── components/
│   │   │   ├── board/                  # SVG HexBoard, Marble, SelectionOverlay, MoveArrows
│   │   │   ├── game/                   # GameClock, CapturedMarbles, MoveHistory, Controls
│   │   │   └── lobby/                  # RoomCodeModal, MatchmakingBanner, DifficultyPicker
│   │   ├── pages/                      # Home, PlayAi, PlayOnline, Replay, Profile, Leaderboard
│   │   ├── state/                      # UI & auth store (Zustand/Context)
│   │   └── main.tsx
│   ├── vite.config.ts                  # Dev COOP/COEP headers + API/SignalR proxy
│   └── package.json
│
└── tests/
    ├── src/                            # xUnit (.NET)
    │   ├── Abalone.Engine.Tests/       # Unit rules tests + shared/conformance/ runner
    │   ├── Abalone.Application.Tests/  # Concurrency locks, Elo, FakeTimeProvider clock tests
    │   └── Abalone.Integration.Tests/  # WebApplicationFactory + Testcontainers Postgres + SignalR
    ├── web/                            # Vitest (frontend unit + Sumito-Q WASM conformance)
    │   ├── board/                      # hexMath & selection filtering tests
    │   └── conformance.test.ts         # Runs shared/conformance/ against Sumito-Q WASM
    └── e2e/                            # Playwright (full-stack browser tests against src/ + web/)
        ├── playwright.config.ts
        ├── package.json
        ├── play-ai.spec.ts             # Full game loop vs. Sumito-Q WASM
        └── multiplayer.spec.ts         # Two browser contexts playing + reconnecting over SignalR
```
