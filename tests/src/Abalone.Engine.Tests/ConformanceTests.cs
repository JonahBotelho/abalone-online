using System.Text.Json;
using System.Text.Json.Serialization;
using Abalone.Engine.Board;
using Abalone.Engine.Moves;
using Abalone.Engine.Notation;

namespace Abalone.Engine.Tests;

public sealed class ConformanceTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(allowIntegerValues: false) }
    };

    private static readonly IReadOnlyDictionary<string, OpeningVector> OpeningsById =
        ReadVectors<OpeningVector>("openings.json").ToDictionary(vector => vector.Id, StringComparer.Ordinal);

    private static readonly IReadOnlyDictionary<string, EdgeVector> EdgeCasesById =
        ReadVectors<EdgeVector>("edge-cases.json").ToDictionary(vector => vector.Id, StringComparer.Ordinal);

    public static IEnumerable<object[]> EdgeCaseIds => EdgeCasesById.Keys.Select(id => new object[] { id });

    [Theory]
    [InlineData("standard", BoardType.Standard)]
    [InlineData("belgian_daisy", BoardType.BelgianDaisy)]
    [InlineData("german_daisy", BoardType.GermanDaisy)]
    public void OpeningMatchesEveryCellAndEveryLegalMove(string id, BoardType type)
    {
        Assert.Equal(Enum.GetValues<BoardType>().Length, OpeningsById.Count);
        var expected = OpeningsById[id];
        var board = Openings.CreateBoard(type);
        AssertPosition(new Position(expected.Black, expected.White, PlayerColor.Black, 0, 0, 0), board);

        var moves = MoveGenerator.GenerateLegalMoves(board);
        Assert.Equal(expected.LegalMoveCount, moves.Count);
        Assert.Equal(expected.LegalMoves, moves.Select(move => move.Notation));
    }

    [Theory]
    [MemberData(nameof(EdgeCaseIds))]
    public void EdgeCaseMatchesLegalityMoveMetadataResultingBoardAndOutcome(string id)
    {
        var vector = EdgeCasesById[id];
        var p = vector.Position;
        var game = new GameState(BoardState.FromMarbles(p.Black.Select(TestCells.Parse),
            p.White.Select(TestCells.Parse), p.SideToMove, p.BlackCaptured, p.WhiteCaptured, p.TurnNumber),
            vector.Rules);
        foreach (var notation in vector.SetupMoves ?? [])
        {
            game.ApplyMove(notation);
            Assert.Equal(GameStatus.InProgress, game.Outcome.Status);
        }

        var before = game.Board;
        var generated = MoveGenerator.GenerateLegalMoves(before);
        if (vector.Expected is not { } expected)
        {
            Assert.DoesNotContain(generated, move => move.Notation == vector.Notation);
            Assert.False(MoveNotation.TryParse(before, vector.Notation, out var invalid));
            Assert.Null(invalid);
            Assert.Throws<ArgumentException>(() => game.ApplyMove(vector.Notation));
            Assert.Same(before, game.Board);
            return;
        }

        var legal = Assert.Single(generated, move => move.Notation == vector.Notation);
        AssertMove(vector.Notation, expected.Move, legal);
        Assert.True(MoveNotation.TryParse(before, vector.Notation, out var parsed));
        AssertMove(vector.Notation, expected.Move, parsed);
        var applied = MoveApplier.Apply(before, parsed);
        AssertPosition(expected.Position, applied.Board);

        var result = game.ApplyMove(vector.Notation);
        AssertMove(vector.Notation, expected.Move, result.Move);
        AssertPosition(expected.Position, result.Board);
        Assert.Same(result.Board, game.Board);
        Assert.Equal(new GameOutcome(expected.Status, expected.EndReason), game.Outcome);
    }

    private static void AssertMove(string notation, ExpectedMove expected, Move actual)
    {
        Assert.Equal(notation, actual.Notation);
        Assert.Equal(notation, MoveNotation.Format(actual));
        Assert.Equal(expected.Kind, actual.Kind);
        Assert.Equal(expected.Direction, actual.Direction);
        Assert.Equal(expected.Marbles, actual.Marbles.Select(coord => coord.ToNotation()));
        Assert.Equal(expected.Targets, actual.Targets.Select(coord => coord.ToNotation()));
        Assert.Equal(expected.PushedMarbles, actual.PushedMarbles.Select(coord => coord.ToNotation()));
        Assert.Equal(expected.EjectedMarble, actual.EjectedMarble?.ToNotation());
    }

    private static void AssertPosition(Position expected, BoardState board)
    {
        var marbles = board.GetMarbles();
        Assert.Equal(expected.Black, CellsFor(PlayerColor.Black));
        Assert.Equal(expected.White, CellsFor(PlayerColor.White));
        Assert.Equal(expected.SideToMove, board.SideToMove);
        Assert.Equal(expected.BlackCaptured, board.BlackCaptured);
        Assert.Equal(expected.WhiteCaptured, board.WhiteCaptured);
        Assert.Equal(expected.TurnNumber, board.TurnNumber);

        IEnumerable<string> CellsFor(PlayerColor color) => marbles.Where(entry => entry.Value == color)
            .Select(entry => entry.Key.ToNotation()).Order(StringComparer.Ordinal);
    }

    private static T[] ReadVectors<T>(string filename)
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null;
             directory = directory.Parent)
        {
            if (!File.Exists(Path.Combine(directory.FullName, "AbaloneOnline.sln")))
                continue;

            var path = Path.Combine(directory.FullName, "shared", "conformance", filename);
            using var stream = File.OpenRead(path);
            return JsonSerializer.Deserialize<T[]>(stream, JsonOptions)
                ?? throw new InvalidDataException($"Missing conformance vectors in '{path}'.");
        }

        throw new DirectoryNotFoundException("Could not locate the AbaloneOnline solution root.");
    }

    private sealed record OpeningVector(string Id, string[] Black, string[] White, int LegalMoveCount,
        string[] LegalMoves);

    private sealed record EdgeVector(string Id, Position Position, string Notation, ExpectedResult? Expected,
        string[]? SetupMoves, GameRulesOptions? Rules);

    private sealed record Position(string[] Black, string[] White, PlayerColor SideToMove, int BlackCaptured,
        int WhiteCaptured, int TurnNumber);

    private sealed record ExpectedResult(ExpectedMove Move, Position Position, GameStatus Status, GameEndReason EndReason);

    private sealed record ExpectedMove(MoveKind Kind, HexDirection Direction, string[] Marbles, string[] Targets,
        string[] PushedMarbles, string? EjectedMarble);
}
