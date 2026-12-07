using Abalone.Engine.Board;
using Abalone.Engine.Notation;

namespace Abalone.Engine.Moves;

public static class MoveGenerator
{
    private static readonly HexDirection[] Directions = Enum.GetValues<HexDirection>();

    // These three axes walk from the ordinally smaller endpoint to the larger one.
    private static readonly HexDirection[] LineAxes = [HexDirection.E, HexDirection.NE, HexDirection.NW];

    /// <summary>Returns the side to move's legal moves in ordinal notation order.</summary>
    public static IReadOnlyList<Move> GenerateLegalMoves(BoardState board)
    {
        ArgumentNullException.ThrowIfNull(board);
        var moves = new List<Move>();
        var own = (CellState)board.SideToMove;
        var opponent = (CellState)board.SideToMove.Opponent();

        foreach (var first in HexCoord.AllCells)
        {
            if (board[first] != own)
                continue;

            foreach (var direction in Directions)
            {
                if (IsEmpty(first.Step(direction)))
                    AddMove([first], direction, MoveKind.Inline);
            }

            foreach (var axis in LineAxes)
            {
                var second = first.Step(axis);
                if (!second.IsOnBoard || board[second] != own)
                    continue;

                GenerateGroup([first, second], axis);
                var third = second.Step(axis);
                if (third.IsOnBoard && board[third] == own)
                    GenerateGroup([first, second, third], axis);
            }
        }

        moves.Sort((left, right) => string.CompareOrdinal(left.Notation, right.Notation));
        return moves.AsReadOnly();

        bool IsEmpty(HexCoord cell) => cell.IsOnBoard && board[cell] == CellState.Empty;

        void GenerateGroup(HexCoord[] line, HexDirection axis)
        {
            var reverse = axis.Opposite();
            GenerateInline(line, axis);
            GenerateInline(line.Reverse().ToArray(), reverse);

            foreach (var direction in Directions)
            {
                if (direction != axis && direction != reverse &&
                    line.All(marble => IsEmpty(marble.Step(direction))))
                {
                    AddMove(line, direction, MoveKind.Broadside);
                }
            }
        }

        void GenerateInline(HexCoord[] line, HexDirection direction)
        {
            var goal = line[^1].Step(direction);
            if (!goal.IsOnBoard || board[goal] == own)
                return;
            if (board[goal] == CellState.Empty)
            {
                AddMove(line, direction, MoveKind.Inline);
                return;
            }

            var pushed = new List<HexCoord>(line.Length - 1);
            var afterOpponents = goal;
            while (afterOpponents.IsOnBoard && board[afterOpponents] == opponent)
            {
                if (pushed.Count == line.Length - 1)
                    return;

                pushed.Add(afterOpponents);
                afterOpponents = afterOpponents.Step(direction);
            }

            if (!afterOpponents.IsOnBoard)
                AddMove(line, direction, MoveKind.Ejection, pushed.AsReadOnly(), pushed[^1]);
            else if (IsEmpty(afterOpponents))
                AddMove(line, direction, MoveKind.Sumito, pushed.AsReadOnly());
        }

        void AddMove(HexCoord[] line, HexDirection direction, MoveKind kind,
            IReadOnlyList<HexCoord>? pushed = null, HexCoord? ejected = null)
        {
            moves.Add(new Move(
                MoveNotation.Format(line, direction, kind),
                Array.AsReadOnly(line),
                direction,
                Array.AsReadOnly(line.Select(marble => marble.Step(direction)).ToArray()),
                kind,
                pushed ?? Array.Empty<HexCoord>(),
                ejected));
        }
    }
}
