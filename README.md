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

## Local Development (Stages 1–3)

- **Stage 1:** Pure C# rules engine (`src/Abalone.Engine`), canonical conformance fixtures (`shared/conformance/`), in-memory pass-and-play dev API (`src/Abalone.Api`), and the interactive React + SVG board UI (`web/`).
- **Stage 2:** Pinned Sumito-Q `v1.1.0` MT/ST WASM artifacts (`web/sumito-q.lock.json` + `web/scripts/fetch-sumito-q.mjs`), dedicated Web Worker with runtime `SharedArrayBuffer` MT/ST selection and thread capping (`web/src/ai/`), offline `LocalAiSession`, and WASM conformance tests (`tests/web/conformance.test.ts`).
- **Stage 3:** Real-time private-room multiplayer (`src/Abalone.Application` + SignalR `GameHub` at `/hubs/game`, per-room `SemaphoreSlim(1, 1)` concurrency locks, `TimeProvider`-backed total/per-move clocks, 60-second disconnect reconnect grace window, mutual draw offers, and automatic color-swap rematches) wired to `OnlineSession` and the Online Setup / Private Room Lobby / Live Match UI in `web/`.

### Run Locally

1. Install frontend dependencies and fetch/verify the pinned Sumito-Q WASM bundles (first time or after bumping `web/sumito-q.lock.json`):
   ```powershell
   npm.cmd --prefix web install
   npm.cmd --prefix web run fetch:wasm
   ```
2. Start the ASP.NET Core backend (`http://localhost:5180`, hosting `/hubs/game` SignalR + REST endpoints — required for **Online Player** and **Same Computer**):
   ```powershell
   dotnet run --project src/Abalone.Api
   ```
3. Start the Vite dev server (`http://localhost:5173`, with `COOP`/`COEP` headers and `/api` + `/hubs` WebSocket proxy enabled):
   ```powershell
   npm.cmd --prefix web run dev
   ```
   - **vs Bot** mode runs 100% client-side in WebAssembly—no backend server is required.
   - **Online Player** mode lets you create a 6-character private room, share the `/room/{code}` invite link with a second browser/incognito window (or another device), and play live over SignalR. The cancellation notice clears after five seconds.

### Run Tests & Build

```powershell
dotnet test AbaloneOnline.sln
npm.cmd --prefix web test
npm.cmd --prefix web run build
```

*(On Windows PowerShell with restricted script execution policies, invoke `npm.cmd` rather than `npm`. `npm.cmd --prefix web run build` automatically fetches missing WASM artifacts via `prebuild`.)*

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
