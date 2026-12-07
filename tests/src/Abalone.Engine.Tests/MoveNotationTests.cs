using Abalone.Engine.Board;
using Abalone.Engine.Moves;
using Abalone.Engine.Notation;

namespace Abalone.Engine.Tests;

public sealed class MoveNotationTests
{
    [Theory]
    [InlineData(BoardType.Standard)]
    [InlineData(BoardType.BelgianDaisy)]
    [InlineData(BoardType.GermanDaisy)]
    public void EveryOpeningMoveRoundTripsAndAppliesByNotationOrRecord(BoardType type)
    {
        var board = Openings.CreateBoard(type);
        var key = board.GetPositionKey();
        foreach (var generated in MoveGenerator.GenerateLegalMoves(board))
        {
            Assert.Equal(generated.Notation, MoveNotation.Format(generated));
            Assert.True(MoveNotation.TryParse(board, generated.Notation, out var parsed));
            Assert.Equal(generated.Notation, parsed.Notation);
            Assert.Equal(generated.Kind, parsed.Kind);
            Assert.Equal(generated.Direction, parsed.Direction);
            Assert.Equal(generated.Marbles, parsed.Marbles);
            Assert.Equal(generated.Targets, parsed.Targets);
            Assert.Equal(generated.PushedMarbles, parsed.PushedMarbles);
            Assert.Equal(generated.EjectedMarble, parsed.EjectedMarble);

            var applied = MoveApplier.Apply(board, generated);
            var appliedByNotation = MoveApplier.ApplyNotation(board, generated.Notation);
            Assert.Equal(appliedByNotation.Board.GetPositionKey(), applied.Board.GetPositionKey());
            Assert.Equal(generated.Notation, applied.Move.Notation);
        }
        Assert.Equal(key, board.GetPositionKey());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("1:E5E6")]
    [InlineData("01:e5e6")]
    [InlineData("1:e5e6*")]
    [InlineData("1:e5-e6")]
    [InlineData("1:e5e7")]
    [InlineData("1:e6e5")]
    [InlineData("1:a1a2")]
    [InlineData("1:e5e6 ")]
    [InlineData(" 1:e5e6")]
    [InlineData("1:e5e6\n")]
    public void NoncanonicalOrIllegalSingleMovesAreRejected(string? notation)
    {
        var board = TestCells.Board("e5", "a1");
        Assert.False(MoveNotation.TryParse(board, notation, out var move));
        Assert.Null(move);
    }

    [Theory]
    [InlineData("3:c5-c3>NW")]
    [InlineData("3:c3-c5>nw")]
    [InlineData("3:c3-c5>E")]
    [InlineData("3:c3-c5>0")]
    [InlineData("3:c3-c5>NW*")]
    [InlineData("2:c3-c5>NW")]
    [InlineData("3:c3-c5>SE ")]
    public void BroadsideSyntaxRequiresOrderedEndpointsExactCountAndDirection(string notation)
    {
        var board = TestCells.Board("c3 c4 c5", "");
        Assert.False(MoveNotation.TryParse(board, notation, out var move));
        Assert.Null(move);
    }

    [Fact]
    public void BroadsideFormatterUsesOrdinalEndpointOrdering()
    {
        var cells = TestCells.ParseMany("c5 c4 c3");
        Assert.Equal("3:c3-c5>NW", MoveNotation.Format(cells, HexDirection.NW, MoveKind.Broadside));
    }

    [Fact]
    public void PushSuffixIsRequiredForBothSumitoAndEjection()
    {
        var sumito = TestCells.Board("e4 e5", "e6");
        var ejection = TestCells.Board("e7 e8", "e9");

        Assert.False(MoveNotation.TryParse(sumito, "2:e4e6", out _));
        Assert.False(MoveNotation.TryParse(ejection, "2:e7e9", out _));
        Assert.True(MoveNotation.TryParse(sumito, "2:e4e6*", out var push));
        Assert.True(MoveNotation.TryParse(ejection, "2:e7e9*", out var eject));
        Assert.Equal(MoveKind.Sumito, push.Kind);
        Assert.Equal(MoveKind.Ejection, eject.Kind);
        Assert.Equal("2:e4e6*", MoveNotation.Format(push));
        Assert.Equal("2:e7e9*", MoveNotation.Format(eject));
    }

    [Fact]
    public void ApplyingARecordValidatesItsMetadataAndTheCurrentBoard()
    {
        var board = TestCells.Board("e7 e8", "e9");
        Assert.True(MoveNotation.TryParse(board, "2:e7e9*", out var move));
        var invalid = new[]
        {
            move with { Notation = "2:e7e9" },
            move with { Marbles = TestCells.ParseMany("e8 e7") },
            move with { Direction = HexDirection.W },
            move with { Targets = TestCells.ParseMany("e7 e8") },
            move with { Kind = MoveKind.Sumito },
            move with { PushedMarbles = Array.Empty<HexCoord>() },
            move with { EjectedMarble = null }
        };

        Assert.All(invalid, candidate => Assert.Throws<ArgumentException>(() => MoveApplier.Apply(board, candidate)));
        var applied = MoveApplier.Apply(board, move);
        Assert.Throws<ArgumentException>(() => MoveApplier.Apply(applied.Board, move));
        Assert.Equal(1, applied.Board.BlackCaptured);
        Assert.Equal(0, board.BlackCaptured);
    }
}
