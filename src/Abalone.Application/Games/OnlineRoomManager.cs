using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using System.Security.Cryptography;
using Abalone.Application.Abstractions;
using Abalone.Application.Contracts;
using Abalone.Engine;
using Abalone.Engine.Board;
using Abalone.Engine.Moves;
using static Abalone.Application.Games.OnlineRoom;

namespace Abalone.Application.Games;

public sealed class OnlineRoomManager(
    TimeProvider timeProvider,
    IGameNotifier notifier,
    OnlineRoomOptions? options = null,
    Func<string>? roomCodeGenerator = null,
    IOnlineGameStore? store = null)
{
    private const string RoomCodeAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    private readonly ConcurrentDictionary<string, OnlineRoom> rooms = new(StringComparer.Ordinal);
    private readonly OnlineRoomOptions roomOptions = options ?? new OnlineRoomOptions();
    private readonly Func<string> generateRoomCode = roomCodeGenerator ?? GenerateRoomCode;

    public async Task RestoreRoomsAsync(CancellationToken ct = default)
    {
        if (store is null)
            return;

        foreach (var state in await store.LoadRoomsAsync(ct))
        {
            var now = timeProvider.GetUtcNow();
            var room = new OnlineRoom(state.Code, state.HostPlayerId, state.BoardType, state.Settings);
            room.Restore(state);
            if (room.Phase is RoomPhase.Finished or RoomPhase.Cancelled &&
                now - room.LastUpdatedAtUtc >= roomOptions.IdleRoomTtl)
            {
                await store.RemoveRoomAsync(room.Code, room.GameId, ct);
                continue;
            }

            room.BeginRecovery(now, roomOptions.DisconnectGracePeriod, state.TurnElapsedSeconds);
            await PersistAsync(room, now);
            room.RefreshSummary();
            rooms.TryAdd(room.Code, room);
        }
    }

    public async Task<OnlineRoomSnapshot> CreateRoomAsync(Guid hostPlayerId, CreateRoomRequest request,
        CancellationToken ct = default)
    {
        var name = NormalizeName(request.DisplayName);
        var color = request.HostColor?.Trim().ToLowerInvariant() switch
        {
            "black" => "black",
            "white" => "white",
            "random" => RandomNumberGenerator.GetInt32(2) == 0 ? "black" : "white",
            _ => throw new OnlineRoomException(400, "invalid_host_color", "Host color must be black, white, or random.")
        };
        var boardType = request.BoardType?.Trim().ToLowerInvariant() switch
        {
            "standard" => BoardType.Standard,
            "belgian_daisy" => BoardType.BelgianDaisy,
            "german_daisy" => BoardType.GermanDaisy,
            _ => throw new OnlineRoomException(400, "invalid_board_type",
                "Board type must be standard, belgian_daisy, or german_daisy.")
        };
        if (request.TimePerPlayerSeconds is <= 0)
            throw new OnlineRoomException(400, "invalid_time_per_player", "Time per player must be positive or null.");
        if (request.IncrementSeconds is < 0)
            throw new OnlineRoomException(400, "invalid_increment", "Increment cannot be negative.");
        if (request.MoveTimeSeconds is <= 0)
            throw new OnlineRoomException(400, "invalid_move_time", "Move time must be positive or null.");
        if (request.MoveLimit is <= 0)
            throw new OnlineRoomException(400, "invalid_move_limit", "Move limit must be positive or null.");

        for (var attempt = 0; attempt < 32; attempt++)
        {
            ct.ThrowIfCancellationRequested();
            var room = new OnlineRoom(NormalizeCode(generateRoomCode()), hostPlayerId, boardType, request);
            room.SetSeat(NewSeat(hostPlayerId, name, color));
            await room.Gate.WaitAsync(ct);
            try
            {
                if (!rooms.TryAdd(room.Code, room))
                    continue;

                var now = timeProvider.GetUtcNow();
                AddEvent(room, $"{name} created the room", now);
                return await PublishAsync(room, now);
            }
            finally
            {
                room.Gate.Release();
            }
        }

        throw new OnlineRoomException(503, "room_code_unavailable", "A room code could not be allocated.");
    }

    public RoomSummaryDto? GetRoomSummary(string roomCode) =>
        rooms.TryGetValue(NormalizeCode(roomCode), out var room) && room.Mode == MatchMode.Private ? room.Summary : null;

    public QueueStatus? FindAssignment(Guid playerId)
    {
        foreach (var room in rooms.Values)
        {
            if (room.Assignment is { } assignment && room.FindSeat(playerId) is not null)
                return assignment;
        }
        return null;
    }

    public async Task<QueueStatus> AssignMatchAsync(MatchReservation reservation, CancellationToken ct)
    {
        // A retry after an uncertain commit must recover the original assignment.
        if (store is not null && await store.LoadAssignedRoomAsync(reservation.GameId, ct) is { } saved)
        {
            var recovered = new OnlineRoom(saved.Code, saved.HostPlayerId, saved.BoardType, saved.Settings);
            recovered.Restore(saved);
            recovered.Committed = saved;
            recovered.LastCheckpointAtUtc = saved.LastUpdatedAtUtc;
            return rooms.GetOrAdd(recovered.Code, recovered).Assignment
                ?? new QueueStatus("idle");
        }

        var settings = new CreateRoomRequest(reservation.First.Name, BoardType: "standard", TimePerPlayerSeconds: 300,
            IncrementSeconds: 3, MoveTimeSeconds: null, MoveLimit: null);
        for (var attempt = 0; attempt < 32; attempt++)
        {
            var now = timeProvider.GetUtcNow();
            var room = new OnlineRoom(NormalizeCode(generateRoomCode()), reservation.First.PlayerId,
                BoardType.Standard, settings);
            room.Reserve(reservation, now.AddSeconds(30), RandomNumberGenerator.GetInt32(2) == 0);
            await room.Gate.WaitAsync(ct);
            try
            {
                if (!rooms.TryAdd(room.Code, room))
                    continue;
                room.LastUpdatedAtUtc = now;
                AddEvent(room, "Match found · Waiting for both players", now);
                await PersistAsync(room, now);
                room.RefreshSummary();
                return room.Assignment!;
            }
            finally
            {
                room.Gate.Release();
            }
        }

        throw new OnlineRoomException(503, "room_code_unavailable", "A room code could not be allocated.");
    }

    public async IAsyncEnumerable<QueueTicket> ExpireMatchAssignmentsAsync([EnumeratorCancellation] CancellationToken ct)
    {
        foreach (var room in rooms.Values)
        {
            if (room.Reservation is null || room.ExpiryHandled || room.ReadyExpiresAtUtc > timeProvider.GetUtcNow())
                continue;
            QueueTicket[] ready;
            await room.Gate.WaitAsync(ct);
            try
            {
                var now = timeProvider.GetUtcNow();
                if (!await ReloadIfNeededAsync(room, ct) || room.Reservation is not { } reservation ||
                    room.ExpiryHandled || room.ReadyExpiresAtUtc > now)
                    continue;
                if (room.Phase == RoomPhase.Matching)
                {
                    room.Phase = RoomPhase.Cancelled;
                    room.LastUpdatedAtUtc = now;
                    AddEvent(room, "Match cancelled before both players were ready", now);
                    await PersistAsync(room, now);
                    room.RefreshSummary();
                }
                ready = new[] { reservation.First, reservation.Second }
                    .Where(ticket => room.FindSeat(ticket.PlayerId)?.IsConnected == true).ToArray();
                room.ExpiryHandled = true;
            }
            finally
            {
                room.Gate.Release();
            }
            foreach (var ticket in ready)
                yield return ticket;
        }
    }

    public Task<OnlineRoomSnapshot> JoinRoomAsync(string roomCode, Guid playerId, string displayName,
        CancellationToken ct = default) =>
        WithRoomAsync(roomCode, ct, async (room, now) =>
        {
            if (room.Mode != MatchMode.Private)
                throw RoomClosed();
            var seat = room.FindSeat(playerId);
            if (seat is not null)
            {
                var name = string.IsNullOrWhiteSpace(displayName) ? seat.DisplayName : NormalizeName(displayName);
                if (SettleExpired(room, now) && room.Phase == RoomPhase.Cancelled)
                    return await PublishAsync(room, now);

                Reconnect(room, seat with { DisplayName = name }, now);
                return await PublishAsync(room, now, removeCancelled: false);
            }

            if (room.Phase is RoomPhase.Cancelled or RoomPhase.Finished)
                throw RoomClosed();
            if (room.Phase != RoomPhase.Waiting)
                throw new OnlineRoomException(409, "room_full", "Both seats are occupied.");
            var guestName = NormalizeName(displayName);
            if (SettleExpired(room, now))
            {
                await PublishAsync(room, now);
                throw RoomClosed();
            }

            room.SetSeat(NewSeat(playerId, guestName, room.BlackSeat is null ? "black" : "white"));
            room.Phase = RoomPhase.Playing;
            room.TurnStartedAtUtc = now;
            AddEvent(room, $"{guestName} joined · Match started", now);
            return await PublishAsync(room, now);
        });

    public Task EnsurePlayerSeatedAsync(string roomCode, Guid playerId, CancellationToken ct = default) =>
        WithRoomAsync(roomCode, ct, (room, _) => Task.FromResult(RequireSeat(room, playerId)));

    public Task<OnlineRoomSnapshot> SyncRoomAsync(string roomCode, Guid playerId, CancellationToken ct = default) =>
        WithRoomAsync(roomCode, ct, async (room, now) =>
        {
            var seat = RequireSeat(room, playerId);
            if (room.Phase == RoomPhase.Matching)
            {
                if (room.ReadyExpiresAtUtc <= now)
                    throw new OnlineRoomException(409, "assignment_expired", "The match assignment expired.");
                if (!room.ConfirmReady(seat, now))
                    return room.ToSnapshot();
                if (room.IsPlaying)
                    AddEvent(room, "Both players joined · Match started", now);
                return await PublishAsync(room, now);
            }
            var changed = SettleExpired(room, now);
            if (changed && room.Phase == RoomPhase.Cancelled)
                return await PublishAsync(room, now);
            if (!seat.IsConnected)
            {
                Reconnect(room, seat, now);
                changed = true;
            }

            return changed ? await PublishAsync(room, now, removeCancelled: false) : room.ToSnapshot();
        });

    public Task<OnlineRoomSnapshot> SubmitMoveAsync(string roomCode, Guid playerId, string notation,
        int expectedTurnNumber, CancellationToken ct = default) =>
        WithRoomAsync(roomCode, ct, async (room, now) =>
        {
            if (SettleExpired(room, now))
                return await PublishAsync(room, now);

            RequirePlaying(room);
            var player = room.Game.Board.SideToMove;
            var seat = room.FindSeat(playerId);
            if (seat is null)
                throw NotYourTurn();
            // A retry for a committed turn is stale even after ownership has passed to the opponent.
            if (expectedTurnNumber != room.Game.Board.TurnNumber)
                throw new OnlineRoomException(409, "turn_mismatch", "The expected turn number does not match the current turn.");
            if (seat.Color != ToToken(player))
                throw NotYourTurn();

            ApplyResult result;
            try
            {
                result = room.Game.ApplyMove(notation);
            }
            catch (ArgumentException)
            {
                throw new OnlineRoomException(400, "illegal_move", "The notation does not identify a legal move on this board.");
            }

            var elapsed = room.ElapsedSeconds(now);
            var increment = room.Game.Outcome.Status == GameStatus.InProgress ? room.IncrementSeconds : 0;
            room.ChargeClock(player, elapsed, increment);
            room.RecordTurn(player, result.Move.Notation, ToToken(result.Move.Kind), elapsed, now);
            return await PublishAsync(room, now);
        });

    public Task<OnlineRoomSnapshot> OfferDrawAsync(string roomCode, Guid playerId, CancellationToken ct = default) =>
        WithRoomAsync(roomCode, ct, async (room, now) =>
        {
            var seat = RequireSeat(room, playerId);
            if (SettleExpired(room, now))
                return await PublishAsync(room, now);

            RequirePlaying(room);
            if (room.PendingDrawOffer is { } offer)
            {
                if (offer.OfferedByPlayerId == playerId)
                    throw new OnlineRoomException(409, "draw_already_offered", "You already offered a draw.");
                AgreeDraw(room, seat, now);
            }
            else
            {
                room.PendingDrawOffer = new DrawOfferDto(playerId, seat.Color, now);
                AddEvent(room, $"{seat.DisplayName} offered a draw", now);
            }

            return await PublishAsync(room, now);
        });

    public Task<OnlineRoomSnapshot> RespondDrawAsync(string roomCode, Guid playerId, bool accept,
        CancellationToken ct = default) =>
        WithRoomAsync(roomCode, ct, async (room, now) =>
        {
            var seat = RequireSeat(room, playerId);
            if (room.PendingDrawOffer is not { } offer || offer.OfferedByPlayerId == playerId)
                throw new OnlineRoomException(400, "invalid_draw_response", "There is no opponent's draw offer to respond to.");

            if (SettleExpired(room, now))
                return await PublishAsync(room, now);

            if (accept)
                AgreeDraw(room, seat, now);
            else
            {
                room.PendingDrawOffer = null;
                AddEvent(room, $"{seat.DisplayName} declined the draw", now);
            }

            return await PublishAsync(room, now);
        });

    public Task<OnlineRoomSnapshot> ResignAsync(string roomCode, Guid playerId, CancellationToken ct = default) =>
        WithRoomAsync(roomCode, ct, async (room, now) =>
        {
            var seat = RequireSeat(room, playerId);
            if (SettleExpired(room, now) && !room.IsPlaying)
                return await PublishAsync(room, now);

            RequirePlaying(room);
            var player = SeatColor(seat);
            ChargeActiveTurn(room, now);
            room.Game.Resign(player);
            room.Finish();
            AddEvent(room, $"{seat.DisplayName} resigned", now);
            return await PublishAsync(room, now);
        });

    public Task<OnlineRoomSnapshot> CancelRoomAsync(string roomCode, Guid playerId, CancellationToken ct = default) =>
        WithRoomAsync(roomCode, ct, async (room, now) =>
        {
            if (room.HostPlayerId != playerId)
                throw new OnlineRoomException(403, "not_room_host", "Only the host can cancel a room.");
            if (room.Phase != RoomPhase.Waiting)
                throw RoomClosed();

            room.Phase = RoomPhase.Cancelled;
            AddEvent(room, $"{RequireSeat(room, playerId).DisplayName} cancelled the room", now);
            return await PublishAsync(room, now, removeCancelled: false);
        });

    public Task<OnlineRoomSnapshot> RequestRematchAsync(string roomCode, Guid playerId,
        CancellationToken ct = default) =>
        WithRoomAsync(roomCode, ct, async (room, now) =>
        {
            RequireSeat(room, playerId);
            if (room.Phase != RoomPhase.Finished)
                throw new OnlineRoomException(409, "game_not_finished", "The game must finish before a rematch.");
            if (room.Mode == MatchMode.Ranked)
                throw new OnlineRoomException(409, "ranked_requeue", "Join the ranked queue to play again.");
            if (!room.RematchReadyPlayerIds.Add(playerId))
                return room.ToSnapshot();

            if (room.RematchReadyPlayerIds.Count == 2)
            {
                room.StartRematch(now);
                AddEvent(room, "Rematch started · Colors swapped", now);
            }

            return await PublishAsync(room, now);
        });

    public async Task HandlePlayerDisconnectedAsync(string roomCode, Guid playerId, CancellationToken ct = default)
    {
        if (!rooms.TryGetValue(NormalizeCode(roomCode), out var room))
            return;

        await room.Gate.WaitAsync(ct);
        try
        {
            if (!await ReloadIfNeededAsync(room, ct) || room.Phase == RoomPhase.Cancelled ||
                room.FindSeat(playerId) is not { IsConnected: true } seat)
                return;

            var now = timeProvider.GetUtcNow();
            var grace = roomOptions.DisconnectGracePeriod;
            room.SetSeat(seat with
            {
                IsConnected = false,
                DisconnectedAtUtc = now,
                GraceExpiresAtUtc = now + grace
            });
            AddEvent(room, $"{seat.DisplayName} disconnected ({grace.TotalSeconds:g}s grace)", now);
            await PublishAsync(room, now);
        }
        finally
        {
            room.Gate.Release();
        }
    }

    public async Task<int> SweepActiveRoomsAsync(CancellationToken ct = default)
    {
        var updated = 0;
        foreach (var entry in rooms)
        {
            var room = entry.Value;
            await room.Gate.WaitAsync(ct);
            try
            {
                if (!await ReloadIfNeededAsync(room, ct))
                    continue;

                var now = timeProvider.GetUtcNow();
                if (room.Phase is RoomPhase.Finished or RoomPhase.Cancelled &&
                    now - room.LastUpdatedAtUtc >= roomOptions.IdleRoomTtl)
                {
                    if (store is not null)
                        await store.RemoveRoomAsync(room.Code, room.GameId, ct);
                    rooms.TryRemove(room.Code, out _);
                    updated++;
                }
                else if (SettleExpired(room, now))
                {
                    await PublishAsync(room, now);
                    updated++;
                }
                else if (store is not null && room.IsPlaying && room.RecoveryExpiresAtUtc is null &&
                    (room.MoveTimeSeconds.HasValue || room.RemainingSeconds(room.Game.Board.SideToMove).HasValue) &&
                    now - room.LastCheckpointAtUtc >= roomOptions.ClockCheckpointInterval)
                {
                    await PersistAsync(room, now);
                }
            }
            finally
            {
                room.Gate.Release();
            }
        }

        return updated;
    }

    private async Task<TResult> WithRoomAsync<TResult>(string roomCode, CancellationToken ct,
        Func<OnlineRoom, DateTimeOffset, Task<TResult>> operation)
    {
        if (!rooms.TryGetValue(NormalizeCode(roomCode), out var room))
            throw RoomNotFound();

        await room.Gate.WaitAsync(ct);
        try
        {
            if (!await ReloadIfNeededAsync(room, ct))
                throw RoomNotFound();
            return await operation(room, timeProvider.GetUtcNow());
        }
        finally
        {
            room.Gate.Release();
        }
    }

    private async Task<OnlineRoomSnapshot> PublishAsync(OnlineRoom room, DateTimeOffset now, bool removeCancelled = true)
    {
        room.LastUpdatedAtUtc = now;
        var removeRoom = removeCancelled && room.Phase == RoomPhase.Cancelled;
        await PersistAsync(room, now, removeRoom);
        room.RefreshSummary();
        var snapshot = room.ToSnapshot();
        try
        {
            // Publish committed changes in room order, even if the caller stops waiting.
            await notifier.BroadcastRoomUpdatedAsync(snapshot);
            return snapshot;
        }
        finally
        {
            if (removeRoom)
                rooms.TryRemove(room.Code, out _);
        }
    }

    private async Task PersistAsync(OnlineRoom room, DateTimeOffset now, bool removeRoom = false)
    {
        if (store is null)
            return;

        var state = room.Capture(now);
        try
        {
            // Once a mutation begins under the gate, finish the commit even if the caller disconnects.
            await store.SaveAsync(state, removeRoom, CancellationToken.None);
            room.Committed = state;
            room.LastCheckpointAtUtc = now;
        }
        catch
        {
            if (room.Committed is not { } committed)
                rooms.TryRemove(room.Code, out _);
            else
            {
                room.Restore(committed);
                room.NeedsReload = true;
            }
            throw;
        }
    }

    private async Task<bool> ReloadIfNeededAsync(OnlineRoom room, CancellationToken ct)
    {
        if (!IsRegistered(room))
            return false;
        if (!room.NeedsReload)
            return true;

        // The database may have committed before the connection failed.
        var state = await store!.LoadRoomAsync(room.Code, ct);
        if (state is null)
        {
            rooms.TryRemove(room.Code, out _);
            return false;
        }
        room.Restore(state);
        room.Committed = state;
        room.NeedsReload = false;
        return true;
    }

    private bool SettleExpired(OnlineRoom room, DateTimeOffset now)
    {
        if (room.Phase == RoomPhase.Waiting && room.FindSeat(room.HostPlayerId) is { } host && HasExpired(host, now))
        {
            room.Phase = RoomPhase.Cancelled;
            AddEvent(room, $"{host.DisplayName} abandoned the room", now);
            return true;
        }

        if (!room.IsPlaying)
            return false;

        if (room.RecoveryExpiresAtUtc is { } deadline)
        {
            if (now < deadline)
                return false;

            PlayerColor? absent = room.BlackSeat?.IsConnected == true ? PlayerColor.White
                : room.WhiteSeat?.IsConnected == true ? PlayerColor.Black : null;
            ChargeActiveTurn(room, now);
            room.Game.ApplyAbandonment(absent);
            room.Finish();
            AddEvent(room, "The match was abandoned during server recovery", now);
            return true;
        }

        var turnChanged = SettleClockExpiry(room, now);
        if (!room.IsPlaying)
            return turnChanged;

        var abandoned = ExpiredSeat(room, now);
        if (abandoned is null)
            return turnChanged;

        ChargeActiveTurn(room, now);
        room.Game.ApplyAbandonment(SeatColor(abandoned));
        room.Finish();
        AddEvent(room, $"{abandoned.DisplayName} abandoned the match", now);
        return true;
    }

    private static bool SettleClockExpiry(OnlineRoom room, DateTimeOffset now)
    {
        var player = room.Game.Board.SideToMove;
        var elapsed = room.ElapsedSeconds(now);
        if (room.RemainingSeconds(player) is double remaining && elapsed >= remaining)
        {
            room.Game.ApplyTimeout(player);
            room.ChargeClock(player, elapsed);
            room.Finish();
            return true;
        }

        if (room.MoveTimeSeconds is int moveTime && elapsed >= moveTime)
        {
            room.Game.PassTurn();
            room.ChargeClock(player, elapsed);
            room.RecordTurn(player, "PASS", "pass", elapsed, now);
            return true;
        }

        return false;
    }

    private static RoomSeatDto? ExpiredSeat(OnlineRoom room, DateTimeOffset now)
    {
        var black = room.BlackSeat;
        var white = room.WhiteSeat;
        if (HasExpired(black, now) && (!HasExpired(white, now) || black!.GraceExpiresAtUtc <= white!.GraceExpiresAtUtc))
            return black;
        return HasExpired(white, now) ? white : null;
    }

    private static bool HasExpired(RoomSeatDto? seat, DateTimeOffset now) => seat?.GraceExpiresAtUtc <= now;

    private void AgreeDraw(OnlineRoom room, RoomSeatDto seat, DateTimeOffset now)
    {
        ChargeActiveTurn(room, now);
        room.Game.AgreeDraw();
        room.Finish();
        AddEvent(room, $"{seat.DisplayName} accepted the draw", now);
    }

    private static void ChargeActiveTurn(OnlineRoom room, DateTimeOffset now) =>
        room.ChargeClock(room.Game.Board.SideToMove, room.ElapsedSeconds(now));

    private void Reconnect(OnlineRoom room, RoomSeatDto seat, DateTimeOffset now)
    {
        room.SetSeat(seat with { IsConnected = true, DisconnectedAtUtc = null, GraceExpiresAtUtc = null });
        room.ResumeAfterRecovery(now);
        AddEvent(room, $"{seat.DisplayName} reconnected", now);
    }

    private void AddEvent(OnlineRoom room, string message, DateTimeOffset now) =>
        room.AddEvent(message, now, roomOptions.MaxEventsPerRoom);

    private bool IsRegistered(OnlineRoom room) =>
        rooms.TryGetValue(room.Code, out var registered) && ReferenceEquals(room, registered);

    private static RoomSeatDto NewSeat(Guid playerId, string name, string color) =>
        new(playerId, name, color, true, null, null);

    private static PlayerColor SeatColor(RoomSeatDto seat) =>
        seat.Color == "black" ? PlayerColor.Black : PlayerColor.White;

    private static RoomSeatDto RequireSeat(OnlineRoom room, Guid playerId) =>
        room.FindSeat(playerId) ?? throw new OnlineRoomException(403, "not_seated", "You do not have a seat in this room.");

    private static void RequirePlaying(OnlineRoom room)
    {
        if (!room.IsPlaying)
            throw new OnlineRoomException(409, "game_ended", "The game is not in progress.");
        if (room.RecoveryExpiresAtUtc.HasValue)
            throw new OnlineRoomException(409, "room_recovering", "Wait for both players to reconnect.");
    }

    private static OnlineRoomException RoomNotFound() => new(404, "room_not_found", "The room was not found.");

    private static OnlineRoomException RoomClosed() => new(409, "room_closed", "The room is closed to new players or changes.");

    private static OnlineRoomException NotYourTurn() => new(403, "not_your_turn", "It is not your turn.");

    private static string NormalizeName(string? displayName)
    {
        var name = displayName?.Trim();
        if (name is { Length: > 24 })
            throw new OnlineRoomException(400, "invalid_display_name", "Display name must be at most 24 characters.");
        return string.IsNullOrEmpty(name) ? "Player" : name;
    }

    private static string NormalizeCode(string roomCode) => roomCode.Trim().ToUpperInvariant();

    private static string GenerateRoomCode() => RandomNumberGenerator.GetString(RoomCodeAlphabet, 6);
}
