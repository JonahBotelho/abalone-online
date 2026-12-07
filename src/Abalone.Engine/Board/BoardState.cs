using System.Collections.ObjectModel;

namespace Abalone.Engine.Board;

public sealed class BoardState
{
    private readonly CellState[] cells;

    private BoardState(CellState[] cells, PlayerColor sideToMove, int blackCaptured,
        int whiteCaptured, int turnNumber)
    {
        this.cells = cells;
        SideToMove = sideToMove;
        BlackCaptured = blackCaptured;
        WhiteCaptured = whiteCaptured;
        TurnNumber = turnNumber;
    }

    public CellState this[HexCoord coord] => cells[coord.Index];
    public CellState GetCell(int index) => cells[index];
    public PlayerColor SideToMove { get; }
    public int BlackCaptured { get; }
    public int WhiteCaptured { get; }
    public int TurnNumber { get; }

    public static BoardState FromMarbles(IEnumerable<HexCoord> black, IEnumerable<HexCoord> white,
        PlayerColor sideToMove = PlayerColor.Black, int blackCaptured = 0, int whiteCaptured = 0,
        int turnNumber = 0)
    {
        ArgumentNullException.ThrowIfNull(black);
        ArgumentNullException.ThrowIfNull(white);
        if (sideToMove is not (PlayerColor.Black or PlayerColor.White))
            throw new ArgumentOutOfRangeException(nameof(sideToMove));
        ArgumentOutOfRangeException.ThrowIfNegative(blackCaptured);
        ArgumentOutOfRangeException.ThrowIfNegative(whiteCaptured);
        ArgumentOutOfRangeException.ThrowIfNegative(turnNumber);

        var cells = new CellState[HexCoord.AllCells.Count];
        PlaceMarbles(black, CellState.Black, nameof(black));
        PlaceMarbles(white, CellState.White, nameof(white));
        return new BoardState(cells, sideToMove, blackCaptured, whiteCaptured, turnNumber);

        void PlaceMarbles(IEnumerable<HexCoord> marbles, CellState color, string parameter)
        {
            foreach (var marble in marbles)
            {
                if (!marble.IsOnBoard)
                    throw new ArgumentException("All marbles must be on the board.", parameter);
                var index = marble.Index;
                if (cells[index] != CellState.Empty)
                    throw new ArgumentException("A cell can contain only one marble.", parameter);
                cells[index] = color;
            }
        }
    }

    public IReadOnlyDictionary<HexCoord, PlayerColor> GetMarbles()
    {
        var marbles = new Dictionary<HexCoord, PlayerColor>();
        for (var index = 0; index < cells.Length; index++)
        {
            if (cells[index] != CellState.Empty)
                marbles.Add(HexCoord.FromIndex(index), (PlayerColor)cells[index]);
        }

        return new ReadOnlyDictionary<HexCoord, PlayerColor>(marbles);
    }

    /// <summary>Each cell as a digit in index order, followed by the side to move as a digit.</summary>
    public string GetPositionKey() => string.Create(cells.Length + 1, this, static (key, board) =>
    {
        for (var index = 0; index < board.cells.Length; index++)
            key[index] = (char)('0' + (int)board.cells[index]);
        key[^1] = (char)('0' + (int)board.SideToMove);
    });

    public BoardState PassTurn() => new(cells, SideToMove.Opponent(), BlackCaptured, WhiteCaptured,
        checked(TurnNumber + 1));

    internal CellState[] CopyCells() => (CellState[])cells.Clone();

    internal BoardState Advance(CellState[] updatedCells, bool ejection) => new(updatedCells,
        SideToMove.Opponent(),
        checked(BlackCaptured + (ejection && SideToMove == PlayerColor.Black ? 1 : 0)),
        checked(WhiteCaptured + (ejection && SideToMove == PlayerColor.White ? 1 : 0)),
        checked(TurnNumber + 1));
}
