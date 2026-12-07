using Abalone.Engine.Board;
using Abalone.Engine.Moves;

namespace Abalone.Engine.Tests;

public sealed class OpeningsTests
{
    [Theory]
    [InlineData(BoardType.Standard, 44)]
    [InlineData(BoardType.BelgianDaisy, 52)]
    [InlineData(BoardType.GermanDaisy, 80)]
    public void OpeningsHaveCorrectCountsAndStartWithBlack(BoardType type, int legalMoveCount)
    {
        var board = Openings.CreateBoard(type);
        var marbles = board.GetMarbles();
        Assert.Equal(14, marbles.Count(entry => entry.Value == PlayerColor.Black));
        Assert.Equal(14, marbles.Count(entry => entry.Value == PlayerColor.White));
        Assert.Equal(33, HexCoord.AllCells.Count(coord => board[coord] == CellState.Empty));
        Assert.All(marbles.Keys, coord => Assert.True(coord.IsOnBoard));
        Assert.Equal(PlayerColor.Black, board.SideToMove);
        Assert.Equal(0, board.TurnNumber);
        Assert.Equal(0, board.BlackCaptured);
        Assert.Equal(0, board.WhiteCaptured);
        Assert.Equal(legalMoveCount, MoveGenerator.GenerateLegalMoves(board).Count);
    }

    [Theory]
    [InlineData(BoardType.BelgianDaisy, "a1 i9 i5 a5")]
    [InlineData(BoardType.GermanDaisy, "b1 h9 h4 b6")]
    public void DaisyOpeningsHaveFourDistinctSevenMarbleClusters(BoardType type, string corners)
    {
        var board = Openings.CreateBoard(type);
        var seeds = corners.Split(' ');
        var seen = new HashSet<HexCoord>();
        for (var index = 0; index < seeds.Length; index++)
        {
            var seed = TestCells.Parse(seeds[index]);
            var color = index < 2 ? CellState.Black : CellState.White;
            Assert.Equal(color, board[seed]);
            Assert.True(seen.Add(seed));
            var cluster = new Queue<HexCoord>();
            cluster.Enqueue(seed);
            var count = 0;
            while (cluster.TryDequeue(out var marble))
            {
                count++;
                foreach (var direction in Enum.GetValues<HexDirection>())
                {
                    var neighbor = marble.Step(direction);
                    if (neighbor.IsOnBoard && board[neighbor] == color && seen.Add(neighbor))
                        cluster.Enqueue(neighbor);
                }
            }

            Assert.Equal(7, count);
        }

        Assert.Equal(28, seen.Count);
    }

    [Fact]
    public void BoardKeepsItsOwnSnapshotAndBothCellAccessorsAgree()
    {
        var black = TestCells.ParseMany("a1 e5");
        var white = TestCells.ParseMany("i9");
        var board = BoardState.FromMarbles(black, white, PlayerColor.White, 2, 3, 17);
        black[0] = TestCells.Parse("a2");
        white[0] = TestCells.Parse("i8");

        Assert.Equal(CellState.Black, board[TestCells.Parse("a1")]);
        Assert.Equal(CellState.White, board[TestCells.Parse("i9")]);
        Assert.Equal(CellState.Empty, board[TestCells.Parse("a2")]);
        Assert.Equal(CellState.Empty, board[TestCells.Parse("i8")]);
        Assert.Equal(PlayerColor.White, board.SideToMove);
        Assert.Equal(2, board.BlackCaptured);
        Assert.Equal(3, board.WhiteCaptured);
        Assert.Equal(17, board.TurnNumber);
        Assert.All(HexCoord.AllCells, coord => Assert.Equal(board[coord], board.GetCell(coord.Index)));
        Assert.Throws<NotSupportedException>(() => ((IDictionary<HexCoord, PlayerColor>)board.GetMarbles()).Clear());
    }

    [Fact]
    public void PositionKeyEncodesOccupancyAndSideIndependentlyOfHistoryAndInputOrder()
    {
        var board = TestCells.Board("a1 i9", "e5");
        var samePosition = BoardState.FromMarbles(TestCells.ParseMany("i9 a1"),
            TestCells.ParseMany("e5"), blackCaptured: 1, whiteCaptured: 2, turnNumber: 17);
        var key = board.GetPositionKey();

        Assert.Equal(62, key.Length);
        Assert.Equal(key, samePosition.GetPositionKey());
        Assert.NotEqual(key, TestCells.Board("a1 i9", "e5", PlayerColor.White).GetPositionKey());
        Assert.NotEqual(key, TestCells.Board("a1 i8", "e5").GetPositionKey());
        Assert.NotEqual(key, TestCells.Board("a1 e5", "i9").GetPositionKey());
        Assert.All(HexCoord.AllCells, coord => Assert.Equal((char)('0' + (int)board[coord]), key[coord.Index]));
        Assert.Equal('1', key[^1]);
    }

    [Fact]
    public void InvalidBoardInputsAreRejected()
    {
        var middle = TestCells.Parse("e5");
        Assert.Throws<ArgumentException>(() => BoardState.FromMarbles([middle], [middle]));
        Assert.Throws<ArgumentException>(() => BoardState.FromMarbles([middle, middle], []));
        Assert.Throws<ArgumentException>(() => BoardState.FromMarbles([], [new HexCoord(5, 0)]));
        Assert.Throws<ArgumentOutOfRangeException>(() => BoardState.FromMarbles([], [], (PlayerColor)0));
        Assert.Throws<ArgumentOutOfRangeException>(() => BoardState.FromMarbles([], [], blackCaptured: -1));
        Assert.Throws<ArgumentOutOfRangeException>(() => BoardState.FromMarbles([], [], whiteCaptured: -1));
        Assert.Throws<ArgumentOutOfRangeException>(() => BoardState.FromMarbles([], [], turnNumber: -1));
        Assert.Throws<ArgumentOutOfRangeException>(() => Openings.CreateBoard((BoardType)3));
    }
}

internal static class TestCells
{
    public static HexCoord Parse(string notation)
    {
        Assert.True(HexCoord.TryParse(notation, out var coord), $"Invalid test cell '{notation}'.");
        return coord;
    }

    public static HexCoord[] ParseMany(string cells) =>
        cells.Split(' ', StringSplitOptions.RemoveEmptyEntries).Select(Parse).ToArray();

    public static BoardState Board(string black, string white, PlayerColor side = PlayerColor.Black) =>
        BoardState.FromMarbles(ParseMany(black), ParseMany(white), side);
}
