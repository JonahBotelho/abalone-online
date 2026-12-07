namespace Abalone.Application.Contracts;

public sealed record CreateRoomRequest(
    string DisplayName,
    string HostColor = "black",
    string BoardType = "standard",
    int? TimePerPlayerSeconds = 300,
    int? IncrementSeconds = 3,
    int? MoveTimeSeconds = null,
    int? MoveLimit = null);

public sealed record RoomSeatDto(
    Guid PlayerId,
    string DisplayName,
    string Color,
    bool IsConnected,
    DateTimeOffset? DisconnectedAtUtc,
    DateTimeOffset? GraceExpiresAtUtc);

public sealed record DrawOfferDto(Guid OfferedByPlayerId, string OfferedByColor, DateTimeOffset OfferedAtUtc);

public sealed record RoomEventDto(string Id, string Message, DateTimeOffset TimestampUtc);

public sealed record OnlineRoomSnapshot(
    string RoomCode,
    Guid GameId,
    string Phase,
    string BoardType,
    RoomSeatDto? BlackSeat,
    RoomSeatDto? WhiteSeat,
    BoardDto Board,
    IReadOnlyList<LegalMoveDto> LegalMoves,
    IReadOnlyList<MoveRecordDto> Moves,
    GameStatusDto Status,
    ClockStateDto Clocks,
    RulesDto Rules,
    DrawOfferDto? PendingDrawOffer,
    IReadOnlyList<Guid> RematchReadyPlayerIds,
    IReadOnlyList<RoomEventDto> Events,
    DateTimeOffset? RecoveryExpiresAtUtc = null,
    string MatchMode = "private",
    DateTimeOffset? ReadyExpiresAtUtc = null);

public sealed record RoomSummaryDto(
    string RoomCode, string Phase, string BoardType, bool HasOpenSeat, string? HostDisplayName);

public sealed class OnlineRoomException(int statusCode, string code, string message) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
    public string Code { get; } = code;
}
