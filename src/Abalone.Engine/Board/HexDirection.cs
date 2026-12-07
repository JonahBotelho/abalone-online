namespace Abalone.Engine.Board;

public enum HexDirection { E, W, NE, NW, SE, SW }

public static class HexDirectionExtensions
{
    public static (int Dq, int Dr) Delta(this HexDirection direction) => direction switch
    {
        HexDirection.E => (1, 0),
        HexDirection.W => (-1, 0),
        HexDirection.NE => (1, -1),
        HexDirection.NW => (0, -1),
        HexDirection.SE => (0, 1),
        HexDirection.SW => (-1, 1),
        _ => throw new ArgumentOutOfRangeException(nameof(direction))
    };

    public static HexDirection Opposite(this HexDirection direction) => direction switch
    {
        HexDirection.E => HexDirection.W,
        HexDirection.W => HexDirection.E,
        HexDirection.NE => HexDirection.SW,
        HexDirection.NW => HexDirection.SE,
        HexDirection.SE => HexDirection.NW,
        HexDirection.SW => HexDirection.NE,
        _ => throw new ArgumentOutOfRangeException(nameof(direction))
    };

    public static string ToToken(this HexDirection direction) =>
        Enum.GetName(direction) ?? throw new ArgumentOutOfRangeException(nameof(direction));

    public static bool TryParseToken(string? token, out HexDirection direction)
    {
        switch (token)
        {
            case "E": direction = HexDirection.E; return true;
            case "W": direction = HexDirection.W; return true;
            case "NE": direction = HexDirection.NE; return true;
            case "NW": direction = HexDirection.NW; return true;
            case "SE": direction = HexDirection.SE; return true;
            case "SW": direction = HexDirection.SW; return true;
            default: direction = default; return false;
        }
    }
}
