using Abalone.Api.Contracts;
using Abalone.Api.DevPassAndPlay;

namespace Abalone.Api.Tests;

public sealed class DevGameStoreTests
{
    private static readonly CancellationToken NoCancellation = CancellationToken.None;
    private readonly TestTimeProvider time = new();
    private readonly DevGameStore store;

    public DevGameStoreTests() => store = new DevGameStore(time);

    [Theory]
    [InlineData("standard", "standard")]
    [InlineData("belgian_daisy", "belgian_daisy")]
    [InlineData("german_daisy", "german_daisy")]
    [InlineData("BelgianDaisy", "belgian_daisy")]
    [InlineData("GERMANDAISY", "german_daisy")]
    public void OpeningPreviewReturnsCanonicalBoardTypeAndFourteenMarblesPerSide(string input, string type)
    {
        var preview = store.GetOpeningPreview(input);

        Assert.Equal(type, preview.BoardType);
        Assert.Equal("black", preview.Board.SideToMove);
        Assert.Equal(28, preview.Board.Marbles.Count);
        Assert.Equal(14, preview.Board.Marbles.Values.Count(color => color == "black"));
        Assert.Equal(14, preview.Board.Marbles.Values.Count(color => color == "white"));
    }

    [Fact]
    public void OpeningPreviewRejectsInvalidBoardType() =>
        AssertError(400, "invalid_board_type", Assert.Throws<DevGameException>(() => store.GetOpeningPreview("custom")));

    [Theory]
    [InlineData("unknown", 300, 0, null, "invalid_board_type")]
    [InlineData("standard", 0, 0, null, "invalid_time_per_player")]
    [InlineData("standard", -1, 0, null, "invalid_time_per_player")]
    [InlineData("standard", 300, -1, null, "invalid_increment")]
    [InlineData("standard", 300, 0, 0, "invalid_move_limit")]
    public void CreateGameRejectsInvalidSettings(string type, int seconds, int increment, int? limit, string code)
    {
        var request = new CreateDevGameRequest(type, seconds, increment, limit);

        AssertError(400, code, Assert.Throws<DevGameException>(() => store.CreateGame(request)));
    }

    [Fact]
    public void CreateStandardGameInitializesBoardRulesAndClocks()
    {
        var game = store.CreateGame(new());

        Assert.NotEqual(Guid.Empty, game.GameId);
        Assert.Equal("standard", game.BoardType);
        Assert.Equal(0, game.Board.TurnNumber);
        Assert.Equal("black", game.Board.SideToMove);
        Assert.Equal("black", game.Board.Marbles["a1"]);
        Assert.Equal("white", game.Board.Marbles["i9"]);
        Assert.Equal(44, game.LegalMoves.Count);
        var move = Assert.Single(game.LegalMoves, move => move.Notation == "1:c3d3");
        Assert.Equal(new[] { "c3" }, move.Marbles);
        Assert.Equal(new[] { "d3" }, move.Targets);
        Assert.Equal("NW", move.Direction);
        Assert.Equal("inline", move.Kind);
        Assert.Empty(move.PushedMarbles);
        Assert.Null(move.EjectedMarble);
        Assert.Empty(game.Moves);
        Assert.Equal(new GameStatusDto("in_progress", "none", null), game.Status);
        Assert.Equal(new ClockStateDto(300, 0, 300, 300, time.GetUtcNow()), game.Clocks);
        Assert.Equal(new RulesDto(null, true), game.Rules);
    }

    [Fact]
    public async Task SubmitMoveAdvancesTurnAndRecordsTimeAndIncrement()
    {
        var game = store.CreateGame(new(TimePerPlayerSeconds: 30, IncrementSeconds: 2));
        time.Advance(TimeSpan.FromMilliseconds(3250.4));
        var move = game.LegalMoves[0];

        var updated = await store.SubmitMoveAsync(game.GameId, new(move.Notation, 0), NoCancellation);

        Assert.Equal(1, updated.Board.TurnNumber);
        Assert.Equal("white", updated.Board.SideToMove);
        Assert.Equal(new MoveRecordDto(1, "black", move.Notation, move.Kind, 3.25), Assert.Single(updated.Moves));
        Assert.Equal(28.7496, updated.Clocks.BlackRemainingSeconds!.Value, 6);
        Assert.Equal(30, updated.Clocks.WhiteRemainingSeconds);
        Assert.Equal(time.GetUtcNow(), updated.Clocks.ActiveTurnStartedAtUtc);
        Assert.NotEmpty(updated.LegalMoves);
        Assert.Empty(game.Moves);

        time.Advance(TimeSpan.FromSeconds(5));
        var whiteMove = updated.LegalMoves[0];
        var afterWhite = await store.SubmitMoveAsync(game.GameId, new(whiteMove.Notation, 1), NoCancellation);

        Assert.Equal(2, afterWhite.Board.TurnNumber);
        Assert.Equal("black", afterWhite.Board.SideToMove);
        Assert.Equal(27, afterWhite.Clocks.WhiteRemainingSeconds);
        Assert.Equal(updated.Clocks.BlackRemainingSeconds, afterWhite.Clocks.BlackRemainingSeconds);
        Assert.Equal(new MoveRecordDto(2, "white", whiteMove.Notation, whiteMove.Kind, 5), afterWhite.Moves[1]);
    }

    [Fact]
    public async Task IllegalMoveLeavesTurnStartAndClockIntactForRetry()
    {
        var game = store.CreateGame(new(TimePerPlayerSeconds: 10));
        time.Advance(TimeSpan.FromSeconds(2));

        var error = await Assert.ThrowsAsync<DevGameException>(() =>
            store.SubmitMoveAsync(game.GameId, new("illegal", 0), NoCancellation));
        AssertError(400, "illegal_move", error);
        var current = await store.GetGameAsync(game.GameId, NoCancellation);
        Assert.Equal(game.Clocks, current.Clocks);
        Assert.Equal(0, current.Board.TurnNumber);
        Assert.Empty(current.Moves);

        time.Advance(TimeSpan.FromSeconds(1));
        var updated = await store.SubmitMoveAsync(game.GameId, new(game.LegalMoves[0].Notation, 0), NoCancellation);
        Assert.Equal(3, Assert.Single(updated.Moves).DurationSeconds);
        Assert.Equal(7, updated.Clocks.BlackRemainingSeconds);
    }

    [Fact]
    public async Task DuplicateMoveReturnsTurnMismatch()
    {
        var game = store.CreateGame(new());
        var request = new SubmitMoveRequest(game.LegalMoves[0].Notation, game.Board.TurnNumber);
        await store.SubmitMoveAsync(game.GameId, request, NoCancellation);

        var error = await Assert.ThrowsAsync<DevGameException>(() => store.SubmitMoveAsync(game.GameId, request, NoCancellation));

        AssertError(409, "turn_mismatch", error);
    }

    [Fact]
    public async Task ConcurrentMovesOnTheSameTurnAcceptExactlyOne()
    {
        var game = store.CreateGame(new());
        var start = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var attempts = game.LegalMoves.Take(12).Select(async move =>
        {
            await start.Task;
            return await Record.ExceptionAsync(() => store.SubmitMoveAsync(game.GameId,
                new(move.Notation, game.Board.TurnNumber), NoCancellation));
        }).ToArray();

        start.SetResult();
        var results = await Task.WhenAll(attempts);

        Assert.Single(results, exception => exception is null);
        Assert.All(results.OfType<Exception>(), exception =>
            AssertError(409, "turn_mismatch", Assert.IsType<DevGameException>(exception)));
        var updated = await store.GetGameAsync(game.GameId, NoCancellation);
        Assert.Equal(1, updated.Board.TurnNumber);
        Assert.Single(updated.Moves);
    }

    [Fact]
    public async Task MoveAtDeadlineReturnsTimeoutSnapshotWithoutMakingTheMove()
    {
        var game = store.CreateGame(new(TimePerPlayerSeconds: 5, IncrementSeconds: 10));
        time.Advance(TimeSpan.FromSeconds(5));
        var request = new SubmitMoveRequest(game.LegalMoves[0].Notation, 0);

        var timedOut = await store.SubmitMoveAsync(game.GameId, request, NoCancellation);

        Assert.Equal(new GameStatusDto("white_won", "timeout", "white"), timedOut.Status);
        Assert.Equal(new ClockStateDto(5, 10, 0, 5, null), timedOut.Clocks);
        Assert.Equal(0, timedOut.Board.TurnNumber);
        Assert.Empty(timedOut.Moves);
        Assert.Empty(timedOut.LegalMoves);
        AssertError(409, "game_ended", await Assert.ThrowsAsync<DevGameException>(() =>
            store.SubmitMoveAsync(game.GameId, request, NoCancellation)));
    }

    [Fact]
    public async Task ReadingAWhiteTurnCanApplyTimeout()
    {
        var game = store.CreateGame(new(TimePerPlayerSeconds: 5));
        time.Advance(TimeSpan.FromSeconds(1));
        await store.SubmitMoveAsync(game.GameId, new(game.LegalMoves[0].Notation, 0), NoCancellation);
        time.Advance(TimeSpan.FromSeconds(6));

        var timedOut = await store.GetGameAsync(game.GameId, NoCancellation);

        Assert.Equal(new GameStatusDto("black_won", "timeout", "black"), timedOut.Status);
        Assert.Equal(new ClockStateDto(5, 0, 4, 0, null), timedOut.Clocks);
        Assert.Empty(timedOut.LegalMoves);
    }

    [Fact]
    public async Task UntimedGameRecordsDurationWithoutInitializingClocks()
    {
        var game = store.CreateGame(new(TimePerPlayerSeconds: null, IncrementSeconds: null, EnableThreefoldRepetition: false));
        time.Advance(TimeSpan.FromSeconds(600));

        var updated = await store.SubmitMoveAsync(game.GameId, new(game.LegalMoves[0].Notation, 0), NoCancellation);

        Assert.Equal(600, Assert.Single(updated.Moves).DurationSeconds);
        Assert.Equal(new ClockStateDto(null, 0, null, null, null), updated.Clocks);
        Assert.Equal(new RulesDto(null, false), updated.Rules);
    }

    [Fact]
    public async Task MoveReachingLimitDoesNotReceiveIncrement()
    {
        var game = store.CreateGame(new(TimePerPlayerSeconds: 10, IncrementSeconds: 4, MoveLimit: 1));
        time.Advance(TimeSpan.FromSeconds(2));

        var updated = await store.SubmitMoveAsync(game.GameId, new(game.LegalMoves[0].Notation, 0), NoCancellation);

        Assert.Equal(new GameStatusDto("draw", "move_limit", null), updated.Status);
        Assert.Equal(new ClockStateDto(10, 4, 8, 10, null), updated.Clocks);
        Assert.Empty(updated.LegalMoves);
        Assert.Single(updated.Moves);
    }

    [Theory]
    [InlineData(null, "white_won", "white")]
    [InlineData("white", "black_won", "black")]
    public async Task ResignEndsGameAndClearsLegalMoves(string? player, string state, string winner)
    {
        var game = store.CreateGame(new(TimePerPlayerSeconds: 10));
        time.Advance(TimeSpan.FromSeconds(3));

        var resigned = await store.ResignAsync(game.GameId, player, NoCancellation);

        Assert.Equal(new GameStatusDto(state, "resignation", winner), resigned.Status);
        Assert.Equal(new ClockStateDto(10, 0, 7, 10, null), resigned.Clocks);
        Assert.Empty(resigned.LegalMoves);
        AssertError(409, "game_ended", await Assert.ThrowsAsync<DevGameException>(() =>
            store.AgreeDrawAsync(game.GameId, NoCancellation)));
    }

    [Fact]
    public async Task AgreeDrawEndsGameAndClearsLegalMoves()
    {
        var game = store.CreateGame(new());

        var drawn = await store.AgreeDrawAsync(game.GameId, NoCancellation);

        Assert.Equal(new GameStatusDto("draw", "draw_agreed", null), drawn.Status);
        Assert.Null(drawn.Clocks.ActiveTurnStartedAtUtc);
        Assert.Empty(drawn.LegalMoves);
        AssertError(409, "game_ended", await Assert.ThrowsAsync<DevGameException>(() =>
            store.ResignAsync(game.GameId, null, NoCancellation)));
    }

    [Fact]
    public async Task ReadingUnknownGameReturnsNotFound() =>
        AssertError(404, "game_not_found", await Assert.ThrowsAsync<DevGameException>(() =>
            store.GetGameAsync(Guid.Empty, NoCancellation)));

    [Fact]
    public async Task MoveTimeLimitSkipsTurnWithoutEndingGameWhenTotalTimeRemains()
    {
        var game = store.CreateGame(new(TimePerPlayerSeconds: 300, IncrementSeconds: 5, MoveTimeSeconds: 10));
        Assert.Equal(10, game.Clocks.MoveTimeSeconds);
        time.Advance(TimeSpan.FromSeconds(10));

        var skipped = await store.GetGameAsync(game.GameId, NoCancellation);

        Assert.Equal(new GameStatusDto("in_progress", "none", null), skipped.Status);
        Assert.Equal("white", skipped.Board.SideToMove);
        Assert.Equal(1, skipped.Board.TurnNumber);
        Assert.Equal(new MoveRecordDto(1, "black", "PASS", "pass", 10), Assert.Single(skipped.Moves));
        Assert.Equal(290, skipped.Clocks.BlackRemainingSeconds);
        Assert.Equal(300, skipped.Clocks.WhiteRemainingSeconds);
        Assert.Equal(time.GetUtcNow(), skipped.Clocks.ActiveTurnStartedAtUtc);
        Assert.NotEmpty(skipped.LegalMoves);

        // White can immediately play a legal move on turn 1
        time.Advance(TimeSpan.FromSeconds(2));
        var afterWhite = await store.SubmitMoveAsync(game.GameId, new(skipped.LegalMoves[0].Notation, 1), NoCancellation);
        Assert.Equal("black", afterWhite.Board.SideToMove);
        Assert.Equal(2, afterWhite.Board.TurnNumber);
    }

    [Fact]
    public void CreateGameRejectsNonPositiveMoveTime() =>
        AssertError(400, "invalid_move_time", Assert.Throws<DevGameException>(() =>
            store.CreateGame(new(MoveTimeSeconds: 0))));

    private static void AssertError(int statusCode, string code, DevGameException exception)
    {
        Assert.Equal(statusCode, exception.StatusCode);
        Assert.Equal(code, exception.Code);
    }

    private sealed class TestTimeProvider : TimeProvider
    {
        private DateTimeOffset now = new(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);

        public override DateTimeOffset GetUtcNow() => now;

        public void Advance(TimeSpan elapsed) => now += elapsed;
    }
}
