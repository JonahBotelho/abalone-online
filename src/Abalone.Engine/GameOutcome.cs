namespace Abalone.Engine;

public enum GameStatus { InProgress, BlackWon, WhiteWon, Draw }

public enum GameEndReason
{
    None,
    SixEjections,
    MoveLimit,
    ThreefoldRepetition,
    Resignation,
    DrawAgreed,
    Timeout,
    Abandoned
}

public sealed record GameOutcome(GameStatus Status, GameEndReason Reason);
