using Abalone.Engine.Board;

namespace Abalone.Engine.Moves;

public enum MoveKind { Inline, Broadside, Sumito, Ejection }

/// <summary>
/// Inline moves and pushes order marbles from trailing to leading. Broadside moves order
/// marbles along the line from the ordinally smaller endpoint to the larger endpoint.
/// Targets follow the matching source order. Pushed marbles are nearest first, including
/// the ejected marble when present.
/// </summary>
public sealed record Move(string Notation, IReadOnlyList<HexCoord> Marbles, HexDirection Direction,
    IReadOnlyList<HexCoord> Targets, MoveKind Kind, IReadOnlyList<HexCoord> PushedMarbles,
    HexCoord? EjectedMarble);
