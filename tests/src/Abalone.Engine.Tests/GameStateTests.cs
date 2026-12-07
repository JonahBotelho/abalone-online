using Abalone.Engine.Board;

namespace Abalone.Engine.Tests;

public sealed class GameStateTests
{
    [Fact]
    public void PassTurnPreservesMarblesAndAbandonmentAwardsTheOpponent()
    {
        var opening = Openings.CreateBoard(BoardType.Standard);
        var game = new GameState(opening);

        var passed = game.PassTurn();

        Assert.Equal(PlayerColor.White, passed.SideToMove);
        Assert.Equal(opening.TurnNumber + 1, passed.TurnNumber);
        Assert.Equal(opening.GetMarbles(), passed.GetMarbles());
        Assert.Equal(GameStatus.InProgress, game.Outcome.Status);

        var outcome = game.ApplyAbandonment(PlayerColor.White);

        Assert.Equal(new GameOutcome(GameStatus.BlackWon, GameEndReason.Abandoned), outcome);
        Assert.Equal(outcome, game.Outcome);
        Assert.Same(passed, game.Board);
        Assert.Throws<InvalidOperationException>(() => game.ApplyAbandonment(PlayerColor.Black));
        Assert.Throws<InvalidOperationException>(() => game.PassTurn());
    }
}
