namespace Abalone.Engine.Board;

public enum CellState { Empty = 0, Black = 1, White = 2 }

public enum PlayerColor { Black = 1, White = 2 }

public enum BoardType { Standard, BelgianDaisy, GermanDaisy }

public static class PlayerColorExtensions
{
    public static PlayerColor Opponent(this PlayerColor color) => color switch
    {
        PlayerColor.Black => PlayerColor.White,
        PlayerColor.White => PlayerColor.Black,
        _ => throw new ArgumentOutOfRangeException(nameof(color))
    };
}
