using Abalone.Engine;
using Abalone.Engine.Board;

namespace Abalone.Application.Contracts;

public sealed record StoredRoom(
    string Code, Guid GameId, Guid HostPlayerId, BoardType BoardType, CreateRoomRequest Settings,
    string Phase, RoomSeatDto? BlackSeat, RoomSeatDto? WhiteSeat, DrawOfferDto? PendingDrawOffer,
    Guid[] RematchReadyPlayerIds, RoomEventDto[] Events, MoveRecordDto[] Moves, GameOutcome Outcome,
    double? BlackRemainingSeconds, double? WhiteRemainingSeconds, DateTimeOffset TurnStartedAtUtc,
    DateTimeOffset LastUpdatedAtUtc, double TurnElapsedSeconds, DateTimeOffset? RecoveryExpiresAtUtc,
    MatchMode Mode = MatchMode.Private, MatchReservation? Reservation = null, DateTimeOffset? ReadyExpiresAtUtc = null);

public sealed record MatchHistoryItem(
    Guid GameId, string BoardType, string BlackName, string WhiteName, string PlayerColor,
    GameStatusDto Status, DateTimeOffset FinishedAtUtc, int MoveCount, string MatchMode = "private");

public sealed record MatchHistoryPage(IReadOnlyList<MatchHistoryItem> Matches, int? NextOffset);

public sealed record ReplayPage(
    Guid GameId, string BoardType, string BlackName, string WhiteName, GameStatusDto Status,
    int MoveCount, IReadOnlyList<ReplayFrame> Frames);

public sealed record ReplayFrame(BoardDto Board, MoveRecordDto? Move);
