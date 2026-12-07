# Abalone Online development instructions

## Agent workflow

- Read `README.md` and the affected docs before changing behavior. The original project brief is preserved; current user direction supersedes it where they differ. The separately referenced assignment PDF was not supplied.
- Update README and affected docs when behavior, setup or known limits change.
- Do not perform git actions without explicit permission from human developer.

## Architecture & Repository Layout

- **Monorepo** for Abalone Online; the **Sumito-Q** AI agent lives in a separate GitHub repository whose GitHub Actions publish versioned `.wasm` release artifacts.
- **Backend (`src/`, C# / ASP.NET Core + SignalR):** Modular monolith referenced by the root `AbaloneOnline.sln` (alongside `tests/src/*`) and compiled/deployed as a **single container/service** (do not split into microservices):
  - `src/Abalone.Engine` — pure C# rules engine with zero ASP.NET/EF dependencies.
  - `src/Abalone.Application` — match orchestration, per-game concurrency control, clocks, matchmaking, and ratings (no EF/SignalR dependencies).
  - `src/Abalone.Infrastructure` — PostgreSQL persistence (EF Core) and authentication.
  - `src/Abalone.Api` — ASP.NET Core host, REST endpoints, SignalR `GameHub`, background services, and DI composition root.
- **Frontend (`web/`, React + TypeScript + Vite):** Browser SPA using an SVG hex board backed by axial `(q, r)` coordinates, communicating with the backend over REST + SignalR and running Sumito-Q in a Web Worker.
- **Shared conformance (`shared/conformance/`):** Canonical JSON test vectors (openings, sumitos, broadside moves, ejections, repetition/draw edge cases) run against both `Abalone.Engine` and Sumito-Q WASM to prevent rule drift.

## Rules Ownership & Session Design

- **No game-rule duplication in TypeScript:** Do not implement Abalone move-generation or push-validation rules in `web/`.
  - **Online multiplayer:** `Abalone.Engine` on the server is authoritative and includes precomputed `legalMoves[]` in every turn state payload sent over SignalR.
  - **Single-player vs. AI:** Sumito-Q WASM exposes `legal_moves` and `apply_move` (alongside search) so local AI games run without contacting the backend.
- Use a mode-agnostic frontend session abstraction (`LocalAiSession` vs. `OnlineSession`) emitting the same `{ board, legalMoves, status }` state.
- `web/` only performs hex-to-SVG math and synchronous in-memory filtering of `legalMoves[]` for instant marble selection, destination highlighting, and move previews.

## Sumito-Q WASM & Browser Constraints

- **Web Worker is mandatory** for Sumito-Q execution so AI search never blocks UI rendering or SignalR keep-alive heartbeats. Support clean worker termination/recreation on resign or game reset and bound WASM memory usage.
- **Dual-build runtime selection:** Support both multi-threaded (`mt`, `SharedArrayBuffer`) and single-threaded (`st`) WASM artifacts. Feature-detect `self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'` at runtime, cap worker threads (e.g., `Math.min(4, hardwareConcurrency - 1)`), and fall back transparently to `st` when unavailable.
- **Cross-Origin Isolation headers:** Serve the frontend with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` (both in dev and production).
  - Use **redirect-based OAuth** rather than popup OAuth (`COOP: same-origin` breaks `window.opener`).
  - Self-host frontend fonts/assets so `COEP` does not block third-party resources.

## Real-Time Multiplayer & Backend Constraints

- **Per-game concurrency serialization:** Guard each active match with a per-game lock (`SemaphoreSlim(1, 1)` or single-reader `System.Threading.Channels` actor) and require `expectedTurnNumber` for idempotent move handling so concurrent moves, resignations, and timeouts cannot race.
- **Identity & reconnection:** Decouple `UserId` from SignalR `Context.ConnectionId` (support multiple tabs and reconnect grace periods) and push full authoritative game state on reconnect.
- **Authoritative clocks:** Track turn clocks server-side using injected `TimeProvider` (for deterministic testing) and enforce timeouts via a background `IHostedService`.
- **Persistence:** Store game metadata and an append-only move log in PostgreSQL so matches support replay and survive server restarts.

## Hosting & Render Free-Tier Limits

- Deploy via a single **Render Blueprint (`render.yaml`)** declaring two separate services from this repo:
  1. **Render Static Site** (`web/` + Sumito-Q `.wasm`, CDN-backed, zero cold starts, with COOP/COEP headers).
  2. **Render Web Service** (Docker container packaging all `src/` backend projects).
- **Cold starts:** Render free Web Services sleep after 15 min idle (~30–60s cold start). Keep local AI play fully usable while the backend wakes, and handle `/health` wake-up and SignalR reconnection gracefully in `web/`.
- **512 MB RAM ceiling:** Configure .NET **Workstation GC** (`<ServerGarbageCollection>false</ServerGarbageCollection>`) and set `DOTNET_GCHeapHardLimit` to prevent OOM kills.
- **Database:** Do not rely on Render's free PostgreSQL (expires after 30 days); use a non-expiring free managed PostgreSQL host (e.g., Neon or Supabase).

## Validation

- Add a small, focused set of tests to verify major functionality remains intact after changes, and run the project's unit tests, build, and data-validation commands as appropriate, reporting exactly what ran.
- All tests belong in `tests/` split into `src/`, `web/`, and `e2e/` subdirectories:
  - `tests/src/` — xUnit tests for `Abalone.Engine` (including `shared/conformance/`), `Abalone.Application` (concurrency, ratings, `FakeTimeProvider` clocks), and integration tests (`WebApplicationFactory` + Testcontainers PostgreSQL + real SignalR clients).
  - `tests/web/` — Frontend unit tests (hex math, `legalMoves[]` selection filtering) and Sumito-Q WASM conformance checks against `shared/conformance/`.
  - `tests/e2e/` — Full-stack Playwright tests covering local AI gameplay and multi-client SignalR multiplayer/reconnection flows.
