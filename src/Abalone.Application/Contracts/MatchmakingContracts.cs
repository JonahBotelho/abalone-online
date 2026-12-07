namespace Abalone.Application.Contracts;

public enum MatchMode { Private, Unranked, Ranked }

public sealed record QueueTicket(Guid PlayerId, string Name, int Rating, MatchMode Mode, DateTimeOffset JoinedAtUtc);

public sealed record MatchReservation(Guid GameId, QueueTicket First, QueueTicket Second);

public sealed record QueueStatus(string State, string? Mode = null, DateTimeOffset? JoinedAtUtc = null,
    string? RoomCode = null, Guid? GameId = null);

public sealed record QueuePlayer(bool IsRegistered, string? Username, int Rating);

public sealed record RankedPlayer(string Username, int Rating, int Wins, int Draws, int Losses);

public sealed record RatingChange(int Before, int After, DateTimeOffset AtUtc);

public sealed record RankedProfile(RankedPlayer Player, IReadOnlyList<RatingChange> RatingHistory);

public sealed record LeaderboardPage(IReadOnlyList<RankedPlayer> Players, int Offset, int? NextOffset);
