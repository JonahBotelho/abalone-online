using System.Diagnostics.CodeAnalysis;
using Abalone.Engine.Board;
using Abalone.Engine.Moves;

namespace Abalone.Engine.Notation;

public static class MoveNotation
{
    public static string Format(Move move)
    {
        ArgumentNullException.ThrowIfNull(move);
        return Format(move.Marbles, move.Direction, move.Kind);
    }

    /// <summary>Formats a move whose marbles are ordered as specified by <see cref="Move"/>.</summary>
    public static string Format(IReadOnlyList<HexCoord> marbles, HexDirection direction, MoveKind kind)
    {
        ArgumentNullException.ThrowIfNull(marbles);
        ArgumentOutOfRangeException.ThrowIfLessThan(marbles.Count, 1);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(marbles.Count, 3);

        var first = marbles[0].ToNotation();
        if (kind == MoveKind.Broadside)
        {
            var last = marbles[^1].ToNotation();
            if (string.CompareOrdinal(first, last) > 0)
                (first, last) = (last, first);
            return FormattableString.Invariant($"{marbles.Count}:{first}-{last}>{direction.ToToken()}");
        }

        var goal = marbles[^1].Step(direction).ToNotation();
        var suffix = kind is MoveKind.Sumito or MoveKind.Ejection ? "*" : "";
        return FormattableString.Invariant($"{marbles.Count}:{first}{goal}{suffix}");
    }

    public static bool TryParse(BoardState board, string? notation, [NotNullWhen(true)] out Move? move)
    {
        ArgumentNullException.ThrowIfNull(board);
        move = notation is null ? null : MoveGenerator.GenerateLegalMoves(board)
            .FirstOrDefault(candidate => string.Equals(candidate.Notation, notation, StringComparison.Ordinal));
        return move is not null;
    }
}
