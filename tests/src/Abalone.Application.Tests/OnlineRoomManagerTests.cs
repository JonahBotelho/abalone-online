using System.Collections.Concurrent;
using Abalone.Application.Abstractions;
using Abalone.Application.Contracts;
using Abalone.Application.Games;

namespace Abalone.Application.Tests;

public sealed class OnlineRoomManagerTests
{
    private readonly TestTimeProvider time = new();
    private readonly RecordingGameNotifier notifier = new();
    private readonly Guid host = Guid.NewGuid();
    private readonly Guid guest = Guid.NewGuid();

    [Fact]
    public async Task CreateAndJoinPublishFullSnapshotsAndRejectAThirdPlayer()
    {
        var rooms = CreateManager(codeGenerator: () => " abC234 ");
        var waiting = await rooms.CreateRoomAsync(host, new CreateRoomRequest("  Host  "));

        Assert.Equal("ABC234", waiting.RoomCode);
        Assert.Equal("waiting", waiting.Phase);
        Assert.Equal(new RoomSeatDto(host, "Host", "black", true, null, null), waiting.BlackSeat);
        Assert.Null(waiting.WhiteSeat);
        Assert.Empty(waiting.LegalMoves);
        Assert.Null(waiting.Clocks.ActiveTurnStartedAtUtc);
        Assert.Equal("Host created the room", Assert.Single(waiting.Events).Message);
        Assert.Equal(new RoomSummaryDto(waiting.RoomCode, "waiting", "standard", true, "Host"),
            rooms.GetRoomSummary(" abc234 "));

        time.Advance(TimeSpan.FromSeconds(15));
        var playing = await rooms.JoinRoomAsync(" abc234 ", guest, " ");

        Assert.Equal("playing", playing.Phase);
        Assert.Equal("Player", playing.WhiteSeat?.DisplayName);
        Assert.Equal("black", playing.Board.SideToMove);
        Assert.NotEmpty(playing.LegalMoves);
        Assert.Equal(time.GetUtcNow(), playing.Clocks.ActiveTurnStartedAtUtc);
        Assert.Equal("Player joined · Match started", playing.Events[^1].Message);
        Assert.False(rooms.GetRoomSummary(waiting.RoomCode)?.HasOpenSeat);
        await AssertError(409, "room_full", () => rooms.JoinRoomAsync(waiting.RoomCode, Guid.NewGuid(), "Visitor"));
        Assert.Equal(new[] { waiting, playing }, notifier.Updates.ToArray());
    }

    [Theory]
    [InlineData("black", "standard")]
    [InlineData("white", "belgian_daisy")]
    [InlineData("random", "german_daisy")]
    public async Task CreateAssignsHostColorAndOpening(string hostColor, string boardType)
    {
        var rooms = CreateManager(codeGenerator: null);
        var room = await rooms.CreateRoomAsync(host, new CreateRoomRequest("Host", hostColor, boardType));

        Assert.Matches("^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$", room.RoomCode);
        var seat = room.BlackSeat ?? room.WhiteSeat;
        Assert.NotNull(seat);
        Assert.Equal(host, seat.PlayerId);
        Assert.NotEqual(room.BlackSeat is null, room.WhiteSeat is null);
        if (hostColor != "random")
            Assert.Equal(hostColor, seat.Color);
        Assert.Equal(boardType, room.BoardType);
        Assert.Equal(28, room.Board.Marbles.Count);
    }

    [Fact]
    public async Task CreateRejectsInvalidConfigurationWithoutCreatingARoom()
    {
        var rooms = CreateManager();
        var valid = new CreateRoomRequest("Host");
        var invalidRequests = new (CreateRoomRequest Request, string Code)[]
        {
            (valid with { DisplayName = new string('x', 25) }, "invalid_display_name"),
            (valid with { HostColor = "green" }, "invalid_host_color"),
            (valid with { BoardType = "unknown" }, "invalid_board_type"),
            (valid with { TimePerPlayerSeconds = 0 }, "invalid_time_per_player"),
            (valid with { IncrementSeconds = -1 }, "invalid_increment"),
            (valid with { MoveTimeSeconds = 0 }, "invalid_move_time"),
            (valid with { MoveLimit = 0 }, "invalid_move_limit")
        };

        foreach (var (request, code) in invalidRequests)
            await AssertError(400, code, () => rooms.CreateRoomAsync(host, request));

        Assert.Empty(notifier.Updates);
    }

    [Fact]
    public async Task CancellationRequiresTheWaitingRoomHostAndRetainsTheClosedSummaryUntilTtl()
    {
        var rooms = CreateManager();
        var waiting = await rooms.CreateRoomAsync(host, new CreateRoomRequest("Host"));
        await AssertError(403, "not_room_host", () => rooms.CancelRoomAsync(waiting.RoomCode, guest));

        var cancelled = await rooms.CancelRoomAsync(waiting.RoomCode, host);

        Assert.Equal("cancelled", cancelled.Phase);
        Assert.Equal("Host cancelled the room", cancelled.Events[^1].Message);
        Assert.Same(cancelled, notifier.Updates.Last());
        await AssertError(409, "room_closed", () => rooms.JoinRoomAsync(waiting.RoomCode, guest, "Guest"));
        time.Advance(TimeSpan.FromMinutes(30));
        Assert.Equal(1, await rooms.SweepActiveRoomsAsync());
        Assert.Null(rooms.GetRoomSummary(waiting.RoomCode));
    }

    [Fact]
    public async Task RematchAutomaticallySwapsSeatsAndResetsGameAndClocks()
    {
        var rooms = CreateManager();
        var game = await StartGame(rooms, new CreateRoomRequest("Host", "white", "belgian_daisy", 30, 2, 10, 20));
        time.Advance(TimeSpan.FromSeconds(2));
        await rooms.SubmitMoveAsync(game.RoomCode, guest, game.LegalMoves[0].Notation, game.Board.TurnNumber);
        await rooms.OfferDrawAsync(game.RoomCode, guest);
        time.Advance(TimeSpan.FromSeconds(3));
        var resigned = await rooms.ResignAsync(game.RoomCode, host);
        Assert.Equal(new GameStatusDto("black_won", "resignation", "black"), resigned.Status);
        Assert.Equal(27, resigned.Clocks.WhiteRemainingSeconds);
        Assert.Null(resigned.PendingDrawOffer);

        var ready = await rooms.RequestRematchAsync(game.RoomCode, host);
        Assert.Equal(host, Assert.Single(ready.RematchReadyPlayerIds));
        Assert.Equal("finished", ready.Phase);
        var rematch = await rooms.RequestRematchAsync(game.RoomCode, guest);

        Assert.Equal("playing", rematch.Phase);
        Assert.NotEqual(game.GameId, rematch.GameId);
        Assert.Equal(host, rematch.BlackSeat?.PlayerId);
        Assert.Equal("black", rematch.BlackSeat?.Color);
        Assert.Equal(guest, rematch.WhiteSeat?.PlayerId);
        Assert.Equal("white", rematch.WhiteSeat?.Color);
        Assert.Equal(game.BoardType, rematch.BoardType);
        Assert.Equal(game.Board.Marbles, rematch.Board.Marbles);
        Assert.Equal(game.Board.TurnNumber, rematch.Board.TurnNumber);
        Assert.Equal(game.Rules, rematch.Rules);
        Assert.Equal(game.Clocks with { ActiveTurnStartedAtUtc = time.GetUtcNow() }, rematch.Clocks);
        Assert.Empty(rematch.Moves);
        Assert.Empty(rematch.RematchReadyPlayerIds);
        Assert.Null(rematch.PendingDrawOffer);
        Assert.NotEmpty(rematch.LegalMoves);
        Assert.Equal("Rematch started · Colors swapped", rematch.Events[^1].Message);
        Assert.Same(rematch, notifier.Updates.Last());
    }

    [Fact]
    public async Task SubmitMoveEnforcesOwnershipAndSerializesTwelveAttemptsForTheSameTurn()
    {
        var rooms = CreateManager();
        var game = await StartGame(rooms);
        var notation = game.LegalMoves[0].Notation;
        await AssertError(403, "not_your_turn",
            () => rooms.SubmitMoveAsync(game.RoomCode, guest, notation, game.Board.TurnNumber));
        await AssertError(400, "illegal_move",
            () => rooms.SubmitMoveAsync(game.RoomCode, host, "invalid", game.Board.TurnNumber));
        time.Advance(TimeSpan.FromMilliseconds(1234));
        var releaseBroadcast = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        notifier.WaitAfterBroadcast = releaseBroadcast.Task;

        async Task<(OnlineRoomSnapshot? Snapshot, OnlineRoomException? Error)> Submit()
        {
            try
            {
                return (await rooms.SubmitMoveAsync(game.RoomCode, host, notation, game.Board.TurnNumber), null);
            }
            catch (OnlineRoomException error)
            {
                return (null, error);
            }
        }

        var attempts = Enumerable.Range(0, 12).Select(_ => Submit()).ToArray();
        var allAttemptsPending = attempts.All(attempt => !attempt.IsCompleted);
        releaseBroadcast.SetResult();
        var results = await Task.WhenAll(attempts);

        Assert.True(allAttemptsPending);
        var moved = Assert.Single(results, result => result.Error is null).Snapshot!;
        var errors = results.Where(result => result.Error is not null).ToArray();
        Assert.Equal(11, errors.Length);
        Assert.All(errors, result =>
        {
            Assert.Equal(409, result.Error!.StatusCode);
            Assert.Equal("turn_mismatch", result.Error.Code);
        });
        var move = Assert.Single(moved.Moves);
        Assert.Equal(new MoveRecordDto(game.Board.TurnNumber + 1, "black", notation, game.LegalMoves[0].Kind, 1.234), move);
        Assert.Equal(301.766, moved.Clocks.BlackRemainingSeconds!.Value, 3);
        Assert.Equal("white", moved.Board.SideToMove);
        Assert.Equal(3, notifier.Updates.Count);
        Assert.Same(moved, notifier.Updates.Last());
    }

    [Fact]
    public async Task DrawOfferCanBeDeclinedReofferedAndAcceptedOnlyByTheOpponent()
    {
        var rooms = CreateManager();
        var game = await StartGame(rooms);
        var offered = await rooms.OfferDrawAsync(game.RoomCode, host);
        Assert.Equal(new DrawOfferDto(host, "black", time.GetUtcNow()), offered.PendingDrawOffer);
        await AssertError(409, "draw_already_offered", () => rooms.OfferDrawAsync(game.RoomCode, host));
        await AssertError(400, "invalid_draw_response", () => rooms.RespondDrawAsync(game.RoomCode, host, true));
        var declined = await rooms.RespondDrawAsync(game.RoomCode, guest, false);
        Assert.Null(declined.PendingDrawOffer);
        Assert.Equal("Guest declined the draw", declined.Events[^1].Message);

        await rooms.OfferDrawAsync(game.RoomCode, host);
        time.Advance(TimeSpan.FromSeconds(5));
        var accepted = await rooms.RespondDrawAsync(game.RoomCode, guest, true);

        Assert.Equal("finished", accepted.Phase);
        Assert.Equal(new GameStatusDto("draw", "draw_agreed", null), accepted.Status);
        Assert.Null(accepted.PendingDrawOffer);
        Assert.Equal(295, accepted.Clocks.BlackRemainingSeconds);
        Assert.Empty(accepted.LegalMoves);
        Assert.Null(accepted.Clocks.ActiveTurnStartedAtUtc);
        Assert.Same(accepted, notifier.Updates.Last());
    }

    [Fact]
    public async Task APlayedMoveClearsTheDrawOfferAndAnOpposingOfferAcceptsIt()
    {
        var rooms = CreateManager();
        var game = await StartGame(rooms);
        await rooms.OfferDrawAsync(game.RoomCode, guest);
        var moved = await rooms.SubmitMoveAsync(game.RoomCode, host, game.LegalMoves[0].Notation, game.Board.TurnNumber);
        Assert.Null(moved.PendingDrawOffer);
        await AssertError(400, "invalid_draw_response", () => rooms.RespondDrawAsync(game.RoomCode, host, true));

        await rooms.OfferDrawAsync(game.RoomCode, host);
        var accepted = await rooms.OfferDrawAsync(game.RoomCode, guest);
        Assert.Equal("draw_agreed", accepted.Status.Reason);
        Assert.Null(accepted.PendingDrawOffer);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task MoveClockExpiryPassesWithoutIncrementAndPublishesOnce(bool settleViaSubmit)
    {
        var rooms = CreateManager();
        var game = await StartGame(rooms, new CreateRoomRequest("Host", TimePerPlayerSeconds: 30, MoveTimeSeconds: 5));
        time.Advance(TimeSpan.FromSeconds(5));

        OnlineRoomSnapshot passed;
        if (settleViaSubmit)
            passed = await rooms.SubmitMoveAsync(game.RoomCode, host, game.LegalMoves[0].Notation, game.Board.TurnNumber);
        else
        {
            Assert.Equal(1, await rooms.SweepActiveRoomsAsync());
            passed = notifier.Updates.Last();
        }

        Assert.Equal("playing", passed.Phase);
        Assert.Equal("white", passed.Board.SideToMove);
        Assert.Equal(game.Board.Marbles, passed.Board.Marbles);
        Assert.Equal(new MoveRecordDto(game.Board.TurnNumber + 1, "black", "PASS", "pass", 5),
            Assert.Single(passed.Moves));
        Assert.Equal(25, passed.Clocks.BlackRemainingSeconds);
        Assert.Equal(30, passed.Clocks.WhiteRemainingSeconds);
        Assert.Equal(time.GetUtcNow(), passed.Clocks.ActiveTurnStartedAtUtc);
        Assert.NotEmpty(passed.LegalMoves);
        Assert.Same(passed, notifier.Updates.Last());
        Assert.Equal(0, await rooms.SweepActiveRoomsAsync());
        Assert.Equal(3, notifier.Updates.Count);
    }

    [Fact]
    public async Task TotalClockExpiryTakesPriorityOverPassAndFinishedRoomIsRemovedAfterTtl()
    {
        var rooms = CreateManager(new OnlineRoomOptions { IdleRoomTtl = TimeSpan.FromMinutes(5) });
        var game = await StartGame(rooms, new CreateRoomRequest("Host", TimePerPlayerSeconds: 10, MoveTimeSeconds: 10));
        time.Advance(TimeSpan.FromSeconds(10));

        Assert.Equal(1, await rooms.SweepActiveRoomsAsync());
        var finished = notifier.Updates.Last();
        Assert.Equal("finished", finished.Phase);
        Assert.Equal(new GameStatusDto("white_won", "timeout", "white"), finished.Status);
        Assert.Equal(0, finished.Clocks.BlackRemainingSeconds);
        Assert.Empty(finished.Moves);
        Assert.Empty(finished.LegalMoves);
        Assert.Null(finished.Clocks.ActiveTurnStartedAtUtc);

        time.Advance(TimeSpan.FromMinutes(5) - TimeSpan.FromSeconds(1));
        Assert.Equal(0, await rooms.SweepActiveRoomsAsync());
        Assert.NotNull(rooms.GetRoomSummary(game.RoomCode));
        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, await rooms.SweepActiveRoomsAsync());
        Assert.Null(rooms.GetRoomSummary(game.RoomCode));
    }

    [Fact]
    public async Task DisconnectedPlayerForfeitsAtSixtySecondsAndDuplicateDisconnectDoesNotExtendGrace()
    {
        var rooms = CreateManager();
        var game = await StartGame(rooms);
        var disconnectedAt = time.GetUtcNow();
        await rooms.HandlePlayerDisconnectedAsync(game.RoomCode, guest);
        var disconnected = notifier.Updates.Last();
        Assert.Equal(new RoomSeatDto(guest, "Guest", "white", false, disconnectedAt, disconnectedAt.AddSeconds(60)),
            disconnected.WhiteSeat);
        Assert.Equal("Guest disconnected (60s grace)", disconnected.Events[^1].Message);
        time.Advance(TimeSpan.FromSeconds(59));
        await rooms.HandlePlayerDisconnectedAsync(game.RoomCode, guest);
        Assert.Same(disconnected, notifier.Updates.Last());
        Assert.Equal(0, await rooms.SweepActiveRoomsAsync());

        time.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(1, await rooms.SweepActiveRoomsAsync());
        var finished = notifier.Updates.Last();
        Assert.Equal("finished", finished.Phase);
        Assert.Equal(new GameStatusDto("black_won", "abandoned", "black"), finished.Status);
        Assert.Equal("Guest abandoned the match", finished.Events[^1].Message);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ReconnectAtFiftyNineSecondsPreservesTheGameAndClearsGrace(bool useJoin)
    {
        var rooms = CreateManager();
        var game = await StartGame(rooms);
        await rooms.HandlePlayerDisconnectedAsync(game.RoomCode, guest);
        time.Advance(TimeSpan.FromSeconds(59));

        var synced = useJoin
            ? await rooms.JoinRoomAsync(game.RoomCode, guest, "  Guest renamed  ")
            : await rooms.SyncRoomAsync(game.RoomCode, guest);

        Assert.Equal("playing", synced.Phase);
        Assert.Equal(game.GameId, synced.GameId);
        Assert.Equal(game.Clocks, synced.Clocks);
        Assert.Equal(game.Board.TurnNumber, synced.Board.TurnNumber);
        Assert.NotEmpty(synced.LegalMoves);
        var displayName = useJoin ? "Guest renamed" : "Guest";
        Assert.Equal(new RoomSeatDto(guest, displayName, "white", true, null, null), synced.WhiteSeat);
        Assert.Equal($"{displayName} reconnected", synced.Events[^1].Message);
        Assert.Same(synced, notifier.Updates.Last());
        time.Advance(TimeSpan.FromSeconds(2));
        Assert.Equal(0, await rooms.SweepActiveRoomsAsync());
    }

    [Fact]
    public async Task ExpiredWaitingRoomPublishesCancellationAndReleasesItsCode()
    {
        var rooms = CreateManager(codeGenerator: () => "ABC234");
        var waiting = await rooms.CreateRoomAsync(host, new CreateRoomRequest("Host"));
        await rooms.HandlePlayerDisconnectedAsync(waiting.RoomCode, host);
        time.Advance(TimeSpan.FromSeconds(60));

        Assert.Equal(1, await rooms.SweepActiveRoomsAsync());
        Assert.Equal("cancelled", notifier.Updates.Last().Phase);
        Assert.Null(rooms.GetRoomSummary(waiting.RoomCode));
        var replacement = await rooms.CreateRoomAsync(guest, new CreateRoomRequest("Guest"));
        Assert.Equal(waiting.RoomCode, replacement.RoomCode);
        Assert.NotEqual(waiting.GameId, replacement.GameId);
    }

    [Fact]
    public async Task SyncRequiresASeatAndPublishesClockExpiryOnlyOnce()
    {
        var rooms = CreateManager();
        var game = await StartGame(rooms, new CreateRoomRequest("Host", TimePerPlayerSeconds: 10));
        await AssertError(403, "not_seated", () => rooms.SyncRoomAsync(game.RoomCode, Guid.NewGuid()));
        await rooms.SyncRoomAsync(game.RoomCode, guest);
        Assert.Equal(2, notifier.Updates.Count);

        time.Advance(TimeSpan.FromSeconds(10));
        var finished = await rooms.SyncRoomAsync(game.RoomCode, guest);
        Assert.Equal(new GameStatusDto("white_won", "timeout", "white"), finished.Status);
        Assert.Same(finished, notifier.Updates.Last());
        await rooms.SyncRoomAsync(game.RoomCode, guest);
        Assert.Equal(3, notifier.Updates.Count);
    }

    private OnlineRoomManager CreateManager(OnlineRoomOptions? options = null, Func<string>? codeGenerator = null) =>
        new(time, notifier, options, codeGenerator);

    private async Task<OnlineRoomSnapshot> StartGame(OnlineRoomManager rooms, CreateRoomRequest? request = null)
    {
        var waiting = await rooms.CreateRoomAsync(host, request ?? new CreateRoomRequest("Host"));
        return await rooms.JoinRoomAsync(waiting.RoomCode, guest, "Guest");
    }

    private static async Task AssertError(int status, string code, Func<Task> operation)
    {
        var exception = await Assert.ThrowsAsync<OnlineRoomException>(operation);
        Assert.Equal(status, exception.StatusCode);
        Assert.Equal(code, exception.Code);
    }

    private sealed class TestTimeProvider : TimeProvider
    {
        private DateTimeOffset now = new(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);

        public override DateTimeOffset GetUtcNow() => now;

        public void Advance(TimeSpan duration) => now += duration;
    }

    private sealed class RecordingGameNotifier : IGameNotifier
    {
        public ConcurrentQueue<OnlineRoomSnapshot> Updates { get; } = new();
        public Task WaitAfterBroadcast { get; set; } = Task.CompletedTask;

        public Task BroadcastRoomUpdatedAsync(OnlineRoomSnapshot snapshot, CancellationToken ct = default)
        {
            Updates.Enqueue(snapshot);
            return WaitAfterBroadcast;
        }
    }
}
