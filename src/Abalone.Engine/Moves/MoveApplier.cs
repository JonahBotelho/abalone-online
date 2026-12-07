using Abalone.Engine.Board;
using Abalone.Engine.Notation;

namespace Abalone.Engine.Moves;

public sealed record ApplyResult(BoardState Board, Move Move);

public static class MoveApplier
{
    /// <exception cref="ArgumentException">The move is illegal or inconsistent with the board.</exception>
    public static ApplyResult Apply(BoardState board, Move move)
    {
        ArgumentNullException.ThrowIfNull(move);
        if (!MoveNotation.TryParse(board, move.Notation, out var legal) ||
            move.Direction != legal.Direction || move.Kind != legal.Kind ||
            move.EjectedMarble != legal.EjectedMarble ||
            !legal.Marbles.SequenceEqual(move.Marbles) ||
            !legal.Targets.SequenceEqual(move.Targets) ||
            !legal.PushedMarbles.SequenceEqual(move.PushedMarbles))
        {
            throw new ArgumentException("The move does not match a legal move on this board.", nameof(move));
        }

        return ApplyLegalMove(board, legal);
    }

    /// <exception cref="ArgumentException">The notation does not identify a legal move on this board.</exception>
    public static ApplyResult ApplyNotation(BoardState board, string notation)
    {
        ArgumentNullException.ThrowIfNull(notation);
        if (!MoveNotation.TryParse(board, notation, out var move))
            throw new ArgumentException("The notation does not identify a legal move on this board.", nameof(notation));

        return ApplyLegalMove(board, move);
    }

    private static ApplyResult ApplyLegalMove(BoardState board, Move move)
    {
        var cells = board.CopyCells();
        foreach (var marble in move.Marbles)
            cells[marble.Index] = CellState.Empty;
        foreach (var marble in move.PushedMarbles)
            cells[marble.Index] = CellState.Empty;

        foreach (var target in move.Targets)
            cells[target.Index] = (CellState)board.SideToMove;
        var opponent = (CellState)board.SideToMove.Opponent();
        foreach (var marble in move.PushedMarbles)
        {
            if (marble != move.EjectedMarble)
                cells[marble.Step(move.Direction).Index] = opponent;
        }

        return new ApplyResult(board.Advance(cells, move.EjectedMarble.HasValue), move);
    }
}
