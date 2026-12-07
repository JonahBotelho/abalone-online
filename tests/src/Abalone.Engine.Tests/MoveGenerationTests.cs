using Abalone.Engine.Board;
using Abalone.Engine.Moves;

namespace Abalone.Engine.Tests;

public sealed class MoveGenerationTests
{
    private static readonly string[] RepetitionCycle = ["1:e5e6", "1:a1a2", "1:e6e5", "1:a2a1"];

    [Theory]
    [InlineData(PlayerColor.Black)]
    [InlineData(PlayerColor.White)]
    public void EverySingleMarbleMovesExactlyToItsOnBoardNeighbors(PlayerColor color)
    {
        foreach (var cell in HexCoord.AllCells)
        {
            var board = color == PlayerColor.Black
                ? BoardState.FromMarbles([cell], [], color)
                : BoardState.FromMarbles([], [cell], color);
            var neighbors = Enum.GetValues<HexDirection>().Select(cell.Step).Where(target => target.IsOnBoard);
            var moves = MoveGenerator.GenerateLegalMoves(board);

            Assert.Equal(neighbors.OrderBy(target => target.Index),
                moves.Select(move => Assert.Single(move.Targets)).OrderBy(target => target.Index));
            Assert.All(moves, move =>
            {
                Assert.Equal(cell, Assert.Single(move.Marbles));
                Assert.Equal(MoveKind.Inline, move.Kind);
                Assert.Empty(move.PushedMarbles);
                Assert.Null(move.EjectedMarble);
            });
        }
    }

    [Theory]
    [InlineData(2, 0, MoveKind.Inline)]
    [InlineData(2, 1, MoveKind.Sumito)]
    [InlineData(2, 2, null)]
    [InlineData(2, 3, null)]
    [InlineData(3, 0, MoveKind.Inline)]
    [InlineData(3, 1, MoveKind.Sumito)]
    [InlineData(3, 2, MoveKind.Sumito)]
    [InlineData(3, 3, null)]
    public void InlineStrengthRulesHoldInAllSixDirections(int ownCount, int enemyCount, MoveKind? kind)
    {
        foreach (var direction in Enum.GetValues<HexDirection>())
        {
            var cells = LineFromEdge(direction);
            var own = cells.Take(ownCount).ToArray();
            var opponents = cells.Skip(ownCount).Take(enemyCount).ToArray();
            var board = BoardState.FromMarbles(own, opponents);
            var moves = MoveGenerator.GenerateLegalMoves(board);
            var matching = moves.Where(move => move.Direction == direction && move.Marbles.SequenceEqual(own));

            if (kind is null)
            {
                Assert.Empty(matching);
                continue;
            }

            var legal = Assert.Single(matching);
            Assert.Equal(kind.Value, legal.Kind);
            Assert.Equal(cells.Skip(1).Take(ownCount), legal.Targets);
            Assert.Equal(opponents, legal.PushedMarbles);
            Assert.Null(legal.EjectedMarble);

            var applied = MoveApplier.Apply(board, legal).Board;
            var advancedOwn = cells.Skip(1).Take(ownCount).ToHashSet();
            var advancedOpponents = cells.Skip(ownCount + 1).Take(enemyCount).ToHashSet();
            foreach (var cell in HexCoord.AllCells)
            {
                var expected = CellState.Empty;
                if (advancedOwn.Contains(cell))
                    expected = CellState.Black;
                else if (advancedOpponents.Contains(cell))
                    expected = CellState.White;
                Assert.Equal(expected, applied[cell]);
            }
            Assert.Equal(PlayerColor.White, applied.SideToMove);
            Assert.Equal(1, applied.TurnNumber);
            Assert.Equal(0, applied.BlackCaptured);
            Assert.Equal(0, applied.WhiteCaptured);
            Assert.Equal(ownCount + enemyCount, board.GetMarbles().Count);
        }
    }

    [Theory]
    [InlineData(2, 1)]
    [InlineData(3, 1)]
    [InlineData(3, 2)]
    public void EjectionsWorkAtEveryEdgeAndOnlyRemoveTheFarthestOpponent(int ownCount, int enemyCount)
    {
        foreach (var direction in Enum.GetValues<HexDirection>())
        {
            var cells = LineFromEdge(direction);
            var own = cells.TakeLast(ownCount + enemyCount).Take(ownCount).ToArray();
            var opponents = cells.TakeLast(enemyCount).ToArray();
            var board = BoardState.FromMarbles(own, opponents);
            var move = Assert.Single(MoveGenerator.GenerateLegalMoves(board), candidate =>
                candidate.Direction == direction && candidate.Marbles.SequenceEqual(own));

            Assert.Equal(MoveKind.Ejection, move.Kind);
            Assert.Equal(opponents[^1], move.EjectedMarble);
            Assert.Equal(opponents, move.PushedMarbles);

            var applied = MoveApplier.Apply(board, move).Board;
            Assert.Equal(1, applied.BlackCaptured);
            Assert.Equal(0, applied.WhiteCaptured);
            Assert.Equal(ownCount + enemyCount - 1, applied.GetMarbles().Count);
            Assert.All(move.Targets, target => Assert.Equal(CellState.Black, applied[target]));
            Assert.All(opponents.SkipLast(1), opponent =>
                Assert.Equal(CellState.White, applied[opponent.Step(direction)]));
            Assert.Equal(CellState.White, board[opponents[^1]]);
        }
    }

    [Theory]
    [InlineData("e4 e5 e6", "e4-e6", HexDirection.E)]
    [InlineData("d4 e5 f6", "d4-f6", HexDirection.NE)]
    [InlineData("d5 e5 f5", "d5-f5", HexDirection.NW)]
    public void OpenThreeMarbleLinesProduceTwoInlineAndFourBroadsideMoves(
        string cells, string endpoints, HexDirection axis)
    {
        var board = TestCells.Board(cells, "");
        var group = TestCells.ParseMany(cells);
        var moves = MoveGenerator.GenerateLegalMoves(board).Where(move => move.Marbles.Count == 3).ToArray();
        var inline = moves.Where(move => move.Kind == MoveKind.Inline).ToArray();
        var broadside = moves.Where(move => move.Kind == MoveKind.Broadside).ToArray();

        Assert.Equal(new[] { axis, axis.Opposite() }.Order(), inline.Select(move => move.Direction).Order());
        Assert.Equal(Enum.GetValues<HexDirection>().Except([axis, axis.Opposite()]).Order(),
            broadside.Select(move => move.Direction).Order());
        Assert.All(broadside, move =>
        {
            Assert.Equal($"3:{endpoints}>{move.Direction}", move.Notation);
            Assert.Equal(group, move.Marbles);
            Assert.Equal(group.Select(marble => marble.Step(move.Direction)), move.Targets);
        });
    }

    [Fact]
    public void LongerLinesAllowValidSubgroupsWithoutDuplicateMoves()
    {
        var board = TestCells.Board("e2 e3 e4 e5", "");
        var notations = MoveGenerator.GenerateLegalMoves(board).Select(move => move.Notation).ToArray();

        Assert.Equal(notations.Order(StringComparer.Ordinal), notations);
        Assert.Equal(notations, MoveGenerator.GenerateLegalMoves(board).Select(move => move.Notation));
        Assert.Equal(notations.Length, notations.Distinct(StringComparer.Ordinal).Count());
        Assert.Contains("3:e2-e4>NW", notations);
        Assert.Contains("3:e3-e5>NW", notations);
        Assert.Contains("2:e3-e4>NW", notations);
        Assert.Contains("3:e4e1", notations);
        Assert.Contains("3:e3e6", notations);
        Assert.DoesNotContain("3:e2e5", notations);
        Assert.DoesNotContain(notations, notation => notation.StartsWith("4:", StringComparison.Ordinal));
    }

    [Fact]
    public void NonCollinearMarblesNeverMakeAThreeMarbleMove()
    {
        var moves = MoveGenerator.GenerateLegalMoves(TestCells.Board("e5 e6 f6", ""));
        Assert.DoesNotContain(moves, move => move.Marbles.Count == 3);
    }

    [Fact]
    public void NoFriendlyMarblesMeansNoLegalMoves() =>
        Assert.Empty(MoveGenerator.GenerateLegalMoves(TestCells.Board("", "e5")));

    [Fact]
    public void ThreefoldRepetitionIncludesTheInitialPositionAndTakesPriorityOverTheMoveLimit()
    {
        var game = new GameState(TestCells.Board("e5", "a1"), new GameRulesOptions(MoveLimit: 8));
        var cycle = RepetitionCycle.Concat(RepetitionCycle).ToArray();
        foreach (var notation in cycle.SkipLast(1))
        {
            game.ApplyMove(notation);
            Assert.Equal(GameStatus.InProgress, game.Outcome.Status);
        }

        game.ApplyMove(cycle[^1]);
        Assert.Equal(new GameOutcome(GameStatus.Draw, GameEndReason.ThreefoldRepetition), game.Outcome);
        Assert.Equal(8, game.Board.TurnNumber);
        Assert.Throws<InvalidOperationException>(() => game.ApplyMove(cycle[0]));
    }

    [Fact]
    public void DisablingRepetitionLetsARepeatedGameContinue()
    {
        var game = new GameState(TestCells.Board("e5", "a1"), new GameRulesOptions(EnableThreefoldRepetition: false));
        foreach (var notation in RepetitionCycle.Concat(RepetitionCycle))
            game.ApplyMove(notation);

        Assert.Equal(new GameOutcome(GameStatus.InProgress, GameEndReason.None), game.Outcome);
    }

    [Theory]
    [InlineData(4, 2, GameStatus.BlackWon)]
    [InlineData(2, 4, GameStatus.WhiteWon)]
    [InlineData(2, 2, GameStatus.Draw)]
    public void MoveLimitUsesCaptureDifferenceAfterTheLimitPly(int black, int white, GameStatus status)
    {
        var board = BoardState.FromMarbles(TestCells.ParseMany("e5"), TestCells.ParseMany("a1"),
            blackCaptured: black, whiteCaptured: white, turnNumber: 10);
        var game = new GameState(board, new GameRulesOptions(MoveLimit: 11));
        Assert.Equal(GameStatus.InProgress, game.Outcome.Status);
        game.ApplyMove("1:e5e6");
        Assert.Equal(new GameOutcome(status, GameEndReason.MoveLimit), game.Outcome);
    }

    [Fact]
    public void SixthWhiteEjectionWinsEvenOnTheMoveLimit()
    {
        var board = BoardState.FromMarbles(TestCells.ParseMany("e1"), TestCells.ParseMany("e2 e3"),
            PlayerColor.White, blackCaptured: 5, whiteCaptured: 5);
        var game = new GameState(board, new GameRulesOptions(MoveLimit: 1));
        game.ApplyMove("2:e3e1*");
        Assert.Equal(new GameOutcome(GameStatus.WhiteWon, GameEndReason.SixEjections), game.Outcome);
    }

    [Fact]
    public void ABoardAlreadyAtAnEndConditionStartsFinished()
    {
        var board = BoardState.FromMarbles([], [], blackCaptured: 6, turnNumber: 20);
        var game = new GameState(board, new GameRulesOptions(MoveLimit: 15));
        Assert.Equal(new GameOutcome(GameStatus.BlackWon, GameEndReason.SixEjections), game.Outcome);
        Assert.Throws<InvalidOperationException>(() => game.AgreeDraw());
        Assert.Throws<ArgumentOutOfRangeException>(() => new GameState(board, new GameRulesOptions(-1)));
    }

    [Theory]
    [InlineData(PlayerColor.Black, GameStatus.WhiteWon)]
    [InlineData(PlayerColor.White, GameStatus.BlackWon)]
    public void ResigningOrTimingOutAwardsTheWinToTheOtherPlayer(PlayerColor player, GameStatus winner)
    {
        var board = TestCells.Board("e5", "a1");
        var resigned = new GameState(board);
        var timedOut = new GameState(board);
        Assert.Equal(new GameOutcome(winner, GameEndReason.Resignation), resigned.Resign(player));
        Assert.Equal(new GameOutcome(winner, GameEndReason.Timeout), timedOut.ApplyTimeout(player));
        Assert.Same(board, resigned.Board);
        Assert.Same(board, timedOut.Board);
        Assert.Throws<InvalidOperationException>(() => resigned.ApplyTimeout(player));
        Assert.Throws<InvalidOperationException>(() => timedOut.Resign(player));
    }

    [Fact]
    public void AcceptedDrawEndsTheGameWithoutChangingTheBoard()
    {
        var board = TestCells.Board("e5", "a1");
        var game = new GameState(board);
        Assert.Equal(new GameOutcome(GameStatus.Draw, GameEndReason.DrawAgreed), game.AgreeDraw());
        Assert.Same(board, game.Board);
        Assert.Throws<InvalidOperationException>(() => game.ApplyMove("1:e5e6"));
    }

    [Fact]
    public void RejectedMoveDoesNotAdvanceTheBoardOrChangeTheOutcome()
    {
        var board = TestCells.Board("e5", "a1");
        var game = new GameState(board);
        Assert.Throws<ArgumentException>(() => game.ApplyMove("1:a1a2"));
        Assert.Same(board, game.Board);
        Assert.Equal(new GameOutcome(GameStatus.InProgress, GameEndReason.None), game.Outcome);
        game.ApplyMove("1:e5e6");
        Assert.Equal(1, game.Board.TurnNumber);
    }

    private static HexCoord[] LineFromEdge(HexDirection direction)
    {
        var center = TestCells.Parse("e5");
        var reverse = direction.Opposite();
        var first = center.Step(reverse).Step(reverse).Step(reverse).Step(reverse);
        var cells = new HexCoord[9];
        cells[0] = first;
        for (var index = 1; index < cells.Length; index++)
            cells[index] = cells[index - 1].Step(direction);
        return cells;
    }
}
