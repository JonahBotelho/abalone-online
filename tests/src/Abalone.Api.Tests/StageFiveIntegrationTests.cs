using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Abalone.Application.Abstractions;
using Abalone.Application.Contracts;
using Abalone.Application.Games;
using Abalone.Engine;
using Abalone.Engine.Board;
using Abalone.Infrastructure.Persistence;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Abalone.Api.Tests;

public sealed partial class PostgresIntegrationTests
{
    [Fact]
    public async Task RankedMatchWaitsForReadinessAndSettlesBothRatingsExactlyOnce()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(45));
        var ct = timeout.Token;
        var connectionString = postgres.GetConnectionString();
        await using (var server = new ApiFactory(connectionString, clock))
        using (var first = server.Browser(new CookieContainer()))
        using (var second = server.Browser(new CookieContainer()))
        {
            var guest = await OpenSessionAsync(first, ct);
            await using (var guestHub = await ConnectAsync(first, guest, ct))
            {
                var denied = await Assert.ThrowsAsync<HubException>(() => guestHub.InvokeAsync<QueueStatus>(
                    "JoinQueue", "ranked", "Guest", ct));
                Assert.Contains("account_required:", denied.Message);
            }
            var accountA = await RegisterAsync(first, guest, "private-a@example.test", ct);
            var accountB = await RegisterAsync(second, await OpenSessionAsync(second, ct), "private-b@example.test", ct);
            Authorize(first, accountA);
            Authorize(second, accountB);
            await using var hubA = await ConnectAsync(first, accountA, ct);
            await using var hubB = await ConnectAsync(second, accountB, ct);

            var unnamed = await Assert.ThrowsAsync<HubException>(() => hubA.InvokeAsync<QueueStatus>("JoinQueue", "ranked", "OldName", ct));
            Assert.Contains("username_required:", unnamed.Message);
            (await first.PutAsJsonAsync("/api/rankings/me", new { username = "Cedar" }, ct)).EnsureSuccessStatusCode();
            using var conflict = await second.PutAsJsonAsync("/api/rankings/me", new { username = "cEdAr" }, ct);
            Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
            (await second.PutAsJsonAsync("/api/rankings/me", new { username = "Heron" }, ct)).EnsureSuccessStatusCode();

            var entry = await hubA.InvokeAsync<QueueStatus>("JoinQueue", "ranked", "Ignored", ct);
            Assert.Equal("queued", entry.State);
            Assert.Equal(entry.JoinedAtUtc, (await hubA.InvokeAsync<QueueStatus>("JoinQueue", "ranked", "Ignored", ct)).JoinedAtUtc);
            await hubB.InvokeAsync<QueueStatus>("JoinQueue", "ranked", "Ignored", ct);
            var assigned = await AssignedAsync(hubA, ct);
            Assert.Equal(assigned, await hubB.InvokeAsync<QueueStatus>("CancelQueue", ct));

            var waiting = await hubA.InvokeAsync<OnlineRoomSnapshot>("SyncRoom", assigned.RoomCode, ct);
            Assert.Equal("matching", waiting.Phase);
            Assert.Null(waiting.Clocks.ActiveTurnStartedAtUtc);
            Assert.Empty(waiting.LegalMoves);
            var playing = await hubB.InvokeAsync<OnlineRoomSnapshot>("SyncRoom", assigned.RoomCode, ct);
            Assert.Equal("playing", playing.Phase);
            Assert.Equal("ranked", playing.MatchMode);
            Assert.Equal(300, playing.Clocks.TimePerPlayerSeconds);
            Assert.Equal(3, playing.Clocks.IncrementSeconds);
            Assert.Contains("Cedar", new[] { playing.BlackSeat?.DisplayName, playing.WhiteSeat?.DisplayName });

            await ExecuteSqlAsync(connectionString, "ALTER TABLE \"GameRatingHistory\" ADD CONSTRAINT test_block_changes CHECK (\"Before\" = \"After\")", ct);
            await Assert.ThrowsAsync<HubException>(() => hubB.InvokeAsync<OnlineRoomSnapshot>("Resign", assigned.RoomCode, ct));
            Assert.Empty((await first.GetFromJsonAsync<LeaderboardPage>("/api/rankings", ct))!.Players);
            Assert.Equal("playing", (await hubA.InvokeAsync<OnlineRoomSnapshot>("SyncRoom", assigned.RoomCode, ct)).Phase);
            await ExecuteSqlAsync(connectionString, "ALTER TABLE \"GameRatingHistory\" DROP CONSTRAINT test_block_changes", ct);
            var result = await hubB.InvokeAsync<OnlineRoomSnapshot>("Resign", assigned.RoomCode, ct);
            Assert.Equal("resignation", result.Status.Reason);
            var denial = await Assert.ThrowsAsync<HubException>(() => hubA.InvokeAsync<OnlineRoomSnapshot>("RequestRematch", assigned.RoomCode, ct));
            Assert.Contains("ranked_requeue:", denial.Message);
        }

        await using var restarted = new ApiFactory(connectionString, clock);
        using var publicClient = restarted.Browser(new CookieContainer());
        var standings = await publicClient.GetFromJsonAsync<LeaderboardPage>("/api/rankings?limit=1", ct);
        Assert.Equal(new RankedPlayer("Cedar", 1216, 1, 0, 0), Assert.Single(standings!.Players));
        Assert.Equal(1, standings.NextOffset);
        var next = await publicClient.GetFromJsonAsync<LeaderboardPage>("/api/rankings?offset=1&limit=1", ct);
        Assert.Equal(new RankedPlayer("Heron", 1184, 0, 0, 1), Assert.Single(next!.Players));
        var profile = await publicClient.GetFromJsonAsync<RankedProfile>("/api/rankings/players/cedar", ct);
        Assert.Equal(1216, Assert.Single(profile!.RatingHistory).After);
        Assert.DoesNotContain("email", await publicClient.GetStringAsync("/api/rankings/players/cedar", ct));
    }

    [Fact]
    public async Task GuestsCanQueueAndReadyPlayerKeepsTheirWaitWhenTheOtherNeverArrives()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(40));
        var ct = timeout.Token;
        await using var server = new ApiFactory(postgres.GetConnectionString(), clock);
        using var first = server.Browser(new CookieContainer());
        using var second = server.Browser(new CookieContainer());
        await using var hubA = await ConnectAsync(first, await OpenSessionAsync(first, ct), ct);
        await using var hubB = await ConnectAsync(second, await OpenSessionAsync(second, ct), ct);
        var initial = await hubA.InvokeAsync<QueueStatus>("JoinQueue", "unranked", "Guest One", ct);
        Assert.Equal("idle", (await hubA.InvokeAsync<QueueStatus>("CancelQueue", ct)).State);
        clock.Advance(1);
        var waiting = await hubA.InvokeAsync<QueueStatus>("JoinQueue", "unranked", "Guest One", ct);
        Assert.NotEqual(initial.JoinedAtUtc, waiting.JoinedAtUtc);
        await hubB.InvokeAsync<QueueStatus>("JoinQueue", "unranked", "Guest Two", ct);
        var assignment = await AssignedAsync(hubA, ct);
        Assert.Equal("matching", (await hubA.InvokeAsync<OnlineRoomSnapshot>("SyncRoom", assignment.RoomCode, ct)).Phase);
        clock.Advance(31);
        await server.Services.GetRequiredService<MatchmakingQueue>().SweepAsync(ct);
        var requeued = await hubA.InvokeAsync<QueueStatus>("QueueStatus", ct);
        Assert.Equal("queued", requeued.State);
        Assert.Equal(waiting.JoinedAtUtc, requeued.JoinedAtUtc);
        Assert.Equal("idle", (await hubB.InvokeAsync<QueueStatus>("QueueStatus", ct)).State);
        Assert.Empty((await first.GetFromJsonAsync<LeaderboardPage>("/api/rankings", ct))!.Players);
    }

    [Fact]
    public async Task CommittedAssignmentIsRecoverableAfterRestartBeforeEitherSeatIsReady()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(35));
        var ct = timeout.Token;
        var cookiesA = new CookieContainer();
        var cookiesB = new CookieContainer();
        var connectionString = postgres.GetConnectionString();
        QueueStatus assignment;
        await using (var server = new ApiFactory(connectionString, clock))
        using (var first = server.Browser(cookiesA))
        using (var second = server.Browser(cookiesB))
        {
            await using var hubA = await ConnectAsync(first, await OpenSessionAsync(first, ct), ct);
            await using var hubB = await ConnectAsync(second, await OpenSessionAsync(second, ct), ct);
            await hubA.InvokeAsync<QueueStatus>("JoinQueue", "unranked", "One", ct);
            await hubB.InvokeAsync<QueueStatus>("JoinQueue", "unranked", "Two", ct);
            assignment = await AssignedAsync(hubA, ct);
        }
        clock.Advance(10);
        await using var restarted = new ApiFactory(connectionString, clock);
        using var restoredA = restarted.Browser(cookiesA);
        using var restoredB = restarted.Browser(cookiesB);
        await using var nextA = await ConnectAsync(restoredA, await OpenSessionAsync(restoredA, ct), ct);
        await using var nextB = await ConnectAsync(restoredB, await OpenSessionAsync(restoredB, ct), ct);
        Assert.Equal(assignment, await nextA.InvokeAsync<QueueStatus>("QueueStatus", ct));
        Assert.Equal(assignment, await nextB.InvokeAsync<QueueStatus>("QueueStatus", ct));
        Assert.Equal("matching", (await nextA.InvokeAsync<OnlineRoomSnapshot>("SyncRoom", assignment.RoomCode, ct)).Phase);
        var started = await nextB.InvokeAsync<OnlineRoomSnapshot>("SyncRoom", assignment.RoomCode, ct);
        Assert.Equal("playing", started.Phase);
        Assert.Equal(assignment.GameId, started.GameId);
        Assert.Equal(clock.GetUtcNow(), started.Clocks.ActiveTurnStartedAtUtc);
    }

    [Fact]
    public async Task MigrationRetainsStageFourPlayersAndPrivateReplays()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(35));
        var ct = timeout.Token;
        var connectionString = postgres.GetConnectionString();
        var options = new DbContextOptionsBuilder<AbaloneDbContext>().UseNpgsql(connectionString).Options;
        await using (var db = new AbaloneDbContext(options))
            await db.GetService<IMigrator>().MigrateAsync("20261207203557_InitialPostgres", ct);

        var black = Guid.NewGuid();
        var white = Guid.NewGuid();
        var gameId = Guid.NewGuid();
        var now = clock.GetUtcNow();
        var state = new StoredRoom("LEGACY", gameId, black, BoardType.Standard, new("Black"), "finished",
            new(black, "Black", "black", false, null, null), new(white, "White", "white", false, null, null),
            null, [], [], [], new GameOutcome(GameStatus.BlackWon, GameEndReason.Resignation), 300, 300, now, now, 0, null);
        var stageFourJson = JsonSerializer.SerializeToNode(state, new JsonSerializerOptions(JsonSerializerDefaults.Web))!.AsObject();
        stageFourJson.Remove("mode");
        stageFourJson.Remove("reservation");
        stageFourJson.Remove("readyExpiresAtUtc");
        await using (var connection = new NpgsqlConnection(connectionString))
        {
            await connection.OpenAsync(ct);
            await using var seed = new NpgsqlCommand("""
                INSERT INTO "Players" ("Id", "UserName", "PasswordHash", "EmailConfirmed", "PhoneNumberConfirmed", "TwoFactorEnabled", "LockoutEnabled", "AccessFailedCount")
                VALUES (@black, 'legacy-a@example.test', 'old-hash', false, false, false, false, 0),
                       (@white, 'legacy-b@example.test', 'old-hash', false, false, false, false, 0);
                INSERT INTO "Games" ("Id", "BlackPlayerId", "WhitePlayerId", "FinishedAtUtc", "State", "MoveCount")
                VALUES (@game, @black, @white, @now, CAST(@state AS jsonb), 0);
                """, connection);
            seed.Parameters.AddWithValue("black", black);
            seed.Parameters.AddWithValue("white", white);
            seed.Parameters.AddWithValue("game", gameId);
            seed.Parameters.AddWithValue("now", now);
            seed.Parameters.AddWithValue("state", stageFourJson.ToJsonString());
            await seed.ExecuteNonQueryAsync(ct);
        }
        await using var server = new ApiFactory(connectionString, clock);
        using var client = server.Browser(new CookieContainer());
        var players = server.Services.GetRequiredService<IRankedPlayerStore>();
        Assert.Equal(new QueuePlayer(true, null, 1200), await players.GetQueuePlayerAsync(black, ct));
        var history = server.Services.GetRequiredService<MatchHistory>();
        Assert.Equal("private", Assert.Single((await history.ListAsync(black, 0, 20, ct)).Matches).MatchMode);
        var replay = await history.ReplayAsync(white, gameId, 0, 20, ct);
        Assert.Equal("resignation", replay!.Status.Reason);
        Assert.Equal(0, Assert.Single(replay.Frames).Board.TurnNumber);
        Assert.Empty((await client.GetFromJsonAsync<LeaderboardPage>("/api/rankings", ct))!.Players);
    }

    private static void Authorize(HttpClient client, BrowserSession session) =>
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session.AccessToken);

    private static async Task<QueueStatus> AssignedAsync(HubConnection hub, CancellationToken ct)
    {
        for (var attempt = 0; attempt < 30; attempt++)
        {
            var status = await hub.InvokeAsync<QueueStatus>("QueueStatus", ct);
            if (status.State == "assigned") return status;
            await Task.Delay(100, ct);
        }
        throw new TimeoutException("The queued players were not paired.");
    }
}
