using Abalone.Engine.Board;

namespace Abalone.Engine.Tests;

public sealed class HexCoordTests
{
    [Theory]
    [InlineData('a', 4, 1, 5)]
    [InlineData('b', 3, 1, 6)]
    [InlineData('c', 2, 1, 7)]
    [InlineData('d', 1, 1, 8)]
    [InlineData('e', 0, 1, 9)]
    [InlineData('f', -1, 2, 9)]
    [InlineData('g', -2, 3, 9)]
    [InlineData('h', -3, 4, 9)]
    [InlineData('i', -4, 5, 9)]
    public void EveryCellInEachRowRoundTrips(char row, int r, int firstColumn, int lastColumn)
    {
        for (var column = 1; column <= 9; column++)
        {
            var notation = $"{row}{column}";
            var expected = new HexCoord(column - 5, r);
            var isValid = column >= firstColumn && column <= lastColumn;
            Assert.Equal(isValid, HexCoord.TryParse(notation, out var coord));
            Assert.Equal(isValid, expected.IsOnBoard);
            if (isValid)
            {
                Assert.Equal(expected, coord);
                Assert.Equal(notation, coord.ToNotation());
                Assert.Equal(coord, HexCoord.FromIndex(coord.Index));
            }
        }
    }

    [Fact]
    public void CellIndicesAreContiguousAndInOrdinalNotationOrder()
    {
        var cells = HexCoord.AllCells;
        Assert.Equal(61, cells.Count);
        Assert.Equal(Enumerable.Range(0, 61), cells.Select(coord => coord.Index));
        Assert.Equal(cells.Select(coord => coord.ToNotation()).Order(StringComparer.Ordinal),
            cells.Select(coord => coord.ToNotation()));
        Assert.Throws<ArgumentOutOfRangeException>(() => HexCoord.FromIndex(-1));
        Assert.Throws<ArgumentOutOfRangeException>(() => HexCoord.FromIndex(61));
    }

    [Theory]
    [InlineData(HexDirection.E, 1, 0, "e6", HexDirection.W)]
    [InlineData(HexDirection.W, -1, 0, "e4", HexDirection.E)]
    [InlineData(HexDirection.NE, 1, -1, "f6", HexDirection.SW)]
    [InlineData(HexDirection.NW, 0, -1, "f5", HexDirection.SE)]
    [InlineData(HexDirection.SE, 0, 1, "d5", HexDirection.NW)]
    [InlineData(HexDirection.SW, -1, 1, "d4", HexDirection.NE)]
    public void DirectionDeltasAndTokensAreExact(HexDirection direction, int dq, int dr,
        string neighbor, HexDirection opposite)
    {
        var center = new HexCoord(0, 0);
        Assert.Equal((dq, dr), direction.Delta());
        Assert.Equal(neighbor, center.Step(direction).ToNotation());
        Assert.Equal(opposite, direction.Opposite());
        Assert.Equal(center, center.Step(direction).Step(opposite));
        Assert.Equal(direction.ToString(), direction.ToToken());
        Assert.True(HexDirectionExtensions.TryParseToken(direction.ToToken(), out var parsed));
        Assert.Equal(direction, parsed);
    }

    [Fact]
    public void SoutheastStepsFromH7KeepTheSameColumn()
    {
        Assert.True(HexCoord.TryParse("h7", out var coord));
        Assert.Equal(new HexCoord(2, -3), coord);
        foreach (var expected in new[] { "g7", "f7", "e7" })
        {
            coord = coord.Step(HexDirection.SE);
            Assert.Equal(expected, coord.ToNotation());
        }
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("E5")]
    [InlineData("e0")]
    [InlineData("e10")]
    [InlineData("j5")]
    [InlineData(" e5")]
    [InlineData("e5 ")]
    [InlineData("e５")]
    public void InvalidCellTextIsRejected(string? notation) =>
        Assert.False(HexCoord.TryParse(notation, out _));

    [Theory]
    [InlineData(null)]
    [InlineData("ne")]
    [InlineData(" E")]
    [InlineData("NW ")]
    [InlineData("0")]
    [InlineData("N")]
    public void InvalidDirectionTokensAreRejected(string? token) =>
        Assert.False(HexDirectionExtensions.TryParseToken(token, out _));

    [Theory]
    [InlineData(int.MinValue, 0)]
    [InlineData(0, int.MaxValue)]
    [InlineData(4, 4)]
    [InlineData(-4, -4)]
    public void OffBoardCoordinatesHaveNoIndexOrNotation(int q, int r)
    {
        var coord = new HexCoord(q, r);
        Assert.False(coord.IsOnBoard);
        Assert.Throws<InvalidOperationException>(() => coord.Index);
        Assert.Throws<InvalidOperationException>(() => coord.ToNotation());
    }
}
