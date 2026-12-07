namespace Abalone.Application.Contracts;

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
    int? MoveTimeSeconds = null,
    double? PausedTurnElapsedSeconds = null);

public sealed record RulesDto(int? MoveLimit, bool EnableThreefoldRepetition);

public sealed record ErrorResponse(string Code, string Message);
