namespace Abalone.Engine.Board;

public readonly record struct HexCoord(int Q, int R)
{
    /// <summary>On-board cells in ordinal notation order, from a1 through i9.</summary>
    public static IReadOnlyList<HexCoord> AllCells { get; } = CreateCells();

    private static readonly Dictionary<HexCoord, int> Indices = AllCells
        .Select((cell, index) => (cell, index))
        .ToDictionary(entry => entry.cell, entry => entry.index);

    public bool IsOnBoard => Q is >= -4 and <= 4 && R is >= -4 and <= 4
        && Math.Abs(Q + R) <= 4;

    public int Index => Indices.TryGetValue(this, out var index)
        ? index
        : throw new InvalidOperationException("An off-board coordinate has no cell index.");

    public HexCoord Step(HexDirection direction)
    {
        var (dq, dr) = direction.Delta();
        return new HexCoord(Q + dq, R + dr);
    }

    public string ToNotation()
    {
        if (!IsOnBoard)
            throw new InvalidOperationException("An off-board coordinate has no cell notation.");

        return string.Concat((char)('e' - R), (char)('5' + Q));
    }

    public static bool TryParse(string? notation, out HexCoord coord)
    {
        if (notation is { Length: 2 } && notation[0] is >= 'a' and <= 'i'
            && notation[1] is >= '1' and <= '9')
        {
            var candidate = new HexCoord(notation[1] - '5', 'e' - notation[0]);
            if (candidate.IsOnBoard)
            {
                coord = candidate;
                return true;
            }
        }

        coord = default;
        return false;
    }

    public static HexCoord FromIndex(int index) => AllCells[index];

    private static IReadOnlyList<HexCoord> CreateCells()
    {
        var cells = new List<HexCoord>(61);
        for (var r = 4; r >= -4; r--)
        {
            for (var q = -4; q <= 4; q++)
            {
                var coord = new HexCoord(q, r);
                if (coord.IsOnBoard)
                    cells.Add(coord);
            }
        }

        return cells.AsReadOnly();
    }
}
