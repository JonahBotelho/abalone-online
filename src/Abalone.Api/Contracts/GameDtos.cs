using System.Text.Json.Serialization;

namespace Abalone.Api.Contracts;

public sealed record CreateDevGameRequest(
    string BoardType = "standard",
    int? TimePerPlayerSeconds = 300,
    int? IncrementSeconds = 0,
    int? MoveLimit = null,
    bool EnableThreefoldRepetition = true,
    int? MoveTimeSeconds = null);

public sealed record SubmitMoveRequest(string Notation, [property: JsonRequired] int ExpectedTurnNumber);

public sealed record ResignRequest(string? Player = null);

public sealed record BoardDto(
    IReadOnlyDictionary<string, string> Marbles,
    string SideToMove,
    int BlackCaptured,
    int WhiteCaptured,
    int TurnNumber);

public sealed record LegalMoveDto(
    string Notation,
    IReadOnlyList<string> Marbles,
    string Direction,
    IReadOnlyList<string> Targets,
    string Kind,
    IReadOnlyList<string> PushedMarbles,
    string? EjectedMarble);

public sealed record MoveRecordDto(int Ply, string Side, string Notation, string Kind, double DurationSeconds);

public sealed record GameStatusDto(string State, string Reason, string? Winner);

public sealed record ClockStateDto(
    int? TimePerPlayerSeconds,
    int IncrementSeconds,
    double? BlackRemainingSeconds,
    double? WhiteRemainingSeconds,
    DateTimeOffset? ActiveTurnStartedAtUtc,
    int? MoveTimeSeconds = null);

public sealed record RulesDto(int? MoveLimit, bool EnableThreefoldRepetition);

public sealed record GameSnapshotDto(
    Guid GameId,
    string BoardType,
    BoardDto Board,
    IReadOnlyList<LegalMoveDto> LegalMoves,
    IReadOnlyList<MoveRecordDto> Moves,
    GameStatusDto Status,
    ClockStateDto Clocks,
    RulesDto Rules);

public sealed record OpeningPreviewDto(string BoardType, BoardDto Board);

public sealed record ErrorResponse(string Code, string Message);
