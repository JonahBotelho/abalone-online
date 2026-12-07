using Abalone.Engine.Board;

namespace Abalone.Engine;

public sealed record GameRulesOptions(int? MoveLimit = null, bool EnableThreefoldRepetition = true);

public static class GameRules
{
    public static GameOutcome Evaluate(BoardState board, GameRulesOptions options, int positionOccurrences)
    {
        ArgumentNullException.ThrowIfNull(board);
        ArgumentNullException.ThrowIfNull(options);

        if (board.BlackCaptured >= 6)
            return Win(PlayerColor.Black, GameEndReason.SixEjections);
        if (board.WhiteCaptured >= 6)
            return Win(PlayerColor.White, GameEndReason.SixEjections);
        if (options.EnableThreefoldRepetition && positionOccurrences >= 3)
            return new GameOutcome(GameStatus.Draw, GameEndReason.ThreefoldRepetition);

        if (options.MoveLimit is int limit && board.TurnNumber >= limit)
        {
            if (board.BlackCaptured == board.WhiteCaptured)
                return new GameOutcome(GameStatus.Draw, GameEndReason.MoveLimit);

            var leader = board.BlackCaptured > board.WhiteCaptured ? PlayerColor.Black : PlayerColor.White;
            return Win(leader, GameEndReason.MoveLimit);
        }

        return new GameOutcome(GameStatus.InProgress, GameEndReason.None);
    }

    internal static GameOutcome Win(PlayerColor winner, GameEndReason reason) =>
        new(winner == PlayerColor.Black ? GameStatus.BlackWon : GameStatus.WhiteWon, reason);
}
