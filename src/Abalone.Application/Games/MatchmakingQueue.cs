using Abalone.Application.Abstractions;
using Abalone.Application.Contracts;

namespace Abalone.Application.Games;

public sealed class MatchmakingQueue(TimeProvider clock, IConnectionTracker connections,
    OnlineRoomManager rooms, IRankedPlayerStore players, IMatchmakingNotifier notifier)
{
    private static readonly QueueStatus Idle = new("idle");
    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly Dictionary<Guid, Entry> waiting = [];
    private MatchReservation? pending;

    public async Task<QueueStatus> JoinAsync(Guid playerId, bool account, string mode, string? displayName,
        CancellationToken ct)
    {
        var matchMode = mode switch
        {
            "ranked" => MatchMode.Ranked,
            "unranked" => MatchMode.Unranked,
            _ => throw new OnlineRoomException(400, "invalid_queue", "Choose ranked or unranked matchmaking.")
        };
        if (matchMode == MatchMode.Ranked && !account)
            throw new OnlineRoomException(403, "account_required", "Sign in to join ranked matchmaking.");

        await gate.WaitAsync(ct);
        try
        {
            await CompleteReservationAsync(ct);
            if (rooms.FindAssignment(playerId) is { } assignment)
                return assignment;
            if (waiting.TryGetValue(playerId, out var existing))
            {
                if (existing.Ticket.Mode != matchMode)
                    throw new OnlineRoomException(409, "already_queued", "Cancel the current search before switching queues.");
                return Status(existing.Ticket);
            }

            var profile = await players.GetQueuePlayerAsync(playerId, ct);
            if (profile is null || (matchMode == MatchMode.Ranked && !profile.IsRegistered))
                throw new OnlineRoomException(403, "account_required", "Sign in again to join matchmaking.");
            if (matchMode == MatchMode.Ranked && profile.Username is null)
                throw new OnlineRoomException(409, "username_required", "Choose a public username before playing ranked.");
            var name = matchMode == MatchMode.Ranked ? profile.Username! : displayName?.Trim();
            if (name?.Length > 24)
                throw new OnlineRoomException(400, "invalid_display_name", "Display name must be at most 24 characters.");
            var ticket = new QueueTicket(playerId, string.IsNullOrEmpty(name) ? "Player" : name,
                profile.Rating, matchMode, clock.GetUtcNow());
            waiting.Add(playerId, new Entry(ticket));
            return Status(ticket);
        }
        finally { gate.Release(); }
    }

    public async Task<QueueStatus> GetStatusAsync(Guid playerId, bool cancel, CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            await CompleteReservationAsync(ct);
            if (rooms.FindAssignment(playerId) is { } assignment)
                return assignment;
            if (cancel)
                waiting.Remove(playerId);
            return waiting.TryGetValue(playerId, out var entry) ? Status(entry.Ticket) : Idle;
        }
        finally { gate.Release(); }
    }

    public async Task SweepAsync(CancellationToken ct)
    {
        await gate.WaitAsync(ct);
        try
        {
            await CompleteReservationAsync(ct);
            await foreach (var ticket in rooms.ExpireMatchAssignmentsAsync(ct))
            {
                if (connections.IsPlayerConnected(ticket.PlayerId))
                    waiting.TryAdd(ticket.PlayerId, new Entry(ticket));
            }

            var now = clock.GetUtcNow();
            var online = new List<QueueTicket>();
            foreach (var (playerId, entry) in waiting)
            {
                if (connections.IsPlayerConnected(playerId))
                {
                    entry.OfflineSince = null;
                    online.Add(entry.Ticket);
                }
                else
                {
                    entry.OfflineSince ??= now;
                    if (now - entry.OfflineSince >= TimeSpan.FromSeconds(60))
                        waiting.Remove(playerId);
                }
            }

            var candidates = online.OrderBy(ticket => ticket.JoinedAtUtc).ToList();
            while (FindPair(candidates, now) is { } pair)
            {
                candidates.Remove(pair.First);
                candidates.Remove(pair.Second);
                if (!connections.IsPlayerConnected(pair.First.PlayerId) || !connections.IsPlayerConnected(pair.Second.PlayerId))
                    continue;
                pending = new MatchReservation(Guid.NewGuid(), pair.First, pair.Second);
                await CompleteReservationAsync(ct);
            }
        }
        finally { gate.Release(); }
    }

    public static (QueueTicket First, QueueTicket Second)? FindPair(IReadOnlyList<QueueTicket> ordered,
        DateTimeOffset now)
    {
        for (var i = 0; i < ordered.Count - 1; i++)
        {
            var first = ordered[i];
            var allowed = 100 * (1 + Math.Floor(Math.Max(0, (now - first.JoinedAtUtc).TotalSeconds) / 15));
            QueueTicket? closest = null;
            var gap = long.MaxValue;
            for (var j = i + 1; j < ordered.Count; j++)
            {
                var other = ordered[j];
                if (other.Mode != first.Mode)
                    continue;
                if (first.Mode == MatchMode.Unranked)
                    return (first, other);
                var difference = Math.Abs((long)first.Rating - other.Rating);
                if (difference <= allowed && difference < gap)
                {
                    closest = other;
                    gap = difference;
                }
            }
            if (closest is not null)
                return (first, closest);
        }
        return null;
    }

    private async Task CompleteReservationAsync(CancellationToken ct)
    {
        if (pending is not { } reservation)
            return;
        await rooms.AssignMatchAsync(reservation, ct);
        waiting.Remove(reservation.First.PlayerId);
        waiting.Remove(reservation.Second.PlayerId);
        pending = null;
        await Task.WhenAll(notifier.QueueChangedAsync(reservation.First.PlayerId),
            notifier.QueueChangedAsync(reservation.Second.PlayerId));
    }

    private static QueueStatus Status(QueueTicket ticket) => new("queued",
        ticket.Mode == MatchMode.Ranked ? "ranked" : "unranked", ticket.JoinedAtUtc);

    private sealed class Entry(QueueTicket ticket)
    {
        public QueueTicket Ticket { get; } = ticket;
        public DateTimeOffset? OfflineSince { get; set; }
    }
}
