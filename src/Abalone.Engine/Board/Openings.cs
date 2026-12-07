namespace Abalone.Engine.Board;

public static class Openings
{
    public static BoardState CreateBoard(BoardType type)
    {
        var (black, white) = type switch
        {
            BoardType.Standard => (
                "a1 a2 a3 a4 a5 b1 b2 b3 b4 b5 b6 c3 c4 c5",
                "i5 i6 i7 i8 i9 h4 h5 h6 h7 h8 h9 g5 g6 g7"),
            BoardType.BelgianDaisy => (
                "a1 a2 b1 b2 b3 c2 c3 i8 i9 h7 h8 h9 g7 g8",
                "i5 i6 h4 h5 h6 g4 g5 a4 a5 b4 b5 b6 c5 c6"),
            BoardType.GermanDaisy => (
                "b1 b2 c1 c2 c3 d2 d3 h8 h9 g7 g8 g9 f7 f8",
                "h4 h5 g3 g4 g5 f3 f4 b5 b6 c5 c6 c7 d6 d7"),
            _ => throw new ArgumentOutOfRangeException(nameof(type))
        };
        return BoardState.FromMarbles(ParseCells(black), ParseCells(white));
    }

    private static IEnumerable<HexCoord> ParseCells(string cells)
    {
        foreach (var notation in cells.Split(' '))
        {
            if (!HexCoord.TryParse(notation, out var coord))
                throw new InvalidOperationException($"Invalid opening cell '{notation}'.");
            yield return coord;
        }
    }
}
