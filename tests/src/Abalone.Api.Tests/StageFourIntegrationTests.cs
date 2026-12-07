using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Abalone.Application.Contracts;
using Abalone.Application.Games;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Npgsql;
using Testcontainers.PostgreSql;

namespace Abalone.Api.Tests;

public sealed partial class PostgresIntegrationTests : IAsyncLifetime
{
    private readonly PostgreSqlContainer postgres = new PostgreSqlBuilder("postgres:17-alpine").Build();
    private readonly TestClock clock = new(DateTimeOffset.UtcNow);

    public Task InitializeAsync() => postgres.StartAsync();
    public async Task DisposeAsync() => await postgres.DisposeAsync();

    [Fact]
    public async Task RestartRecoversClocksAndGuestUpgradeExposesOnlyThePlayersReplay()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(45));
        var ct = timeout.Token;
        var hostCookies = new CookieContainer();
        var guestCookies = new CookieContainer();
        var connectionString = postgres.GetConnectionString();
        OnlineRoomSnapshot saved;
        BrowserSession hostBeforeRestart;

        await using (var server = new ApiFactory(connectionString, clock))
        using (var hostHttp = server.Browser(hostCookies))
        using (var guestHttp = server.Browser(guestCookies))
        {
            hostBeforeRestart = await OpenSessionAsync(hostHttp, ct);
            Assert.Equal(hostBeforeRestart.Player.PlayerId, (await OpenSessionAsync(hostHttp, ct)).Player.PlayerId);
            var guest = await OpenSessionAsync(guestHttp, ct);
            Assert.NotEqual(hostBeforeRestart.Player.PlayerId, guest.Player.PlayerId);
            Assert.True(hostBeforeRestart.Player.IsGuest);

            await using var hostHub = await ConnectAsync(hostHttp, hostBeforeRestart, ct);
            await using var guestHub = await ConnectAsync(guestHttp, guest, ct);
            var room = await hostHub.InvokeAsync<OnlineRoomSnapshot>("CreateRoom",
                new CreateRoomRequest("Host", TimePerPlayerSeconds: 60, IncrementSeconds: 0, MoveTimeSeconds: 8), ct);
            var joined = await guestHub.InvokeAsync<OnlineRoomSnapshot>("JoinRoom", room.RoomCode, "Guest", ct);
            Assert.Equal(hostBeforeRestart.Player.PlayerId, joined.BlackSeat!.PlayerId);

            clock.Advance(1);
            var moved = await hostHub.InvokeAsync<OnlineRoomSnapshot>("SubmitMove", room.RoomCode,
                joined.LegalMoves[0].Notation, 0, ct);
            Assert.Equal(1, moved.Board.TurnNumber);
            clock.Advance(8);
            await server.Services.GetRequiredService<OnlineRoomManager>().SweepActiveRoomsAsync(ct);
            clock.Advance(2);
            await server.Services.GetRequiredService<OnlineRoomManager>().SweepActiveRoomsAsync(ct);
            saved = await hostHub.InvokeAsync<OnlineRoomSnapshot>("SyncRoom", room.RoomCode, ct);
            Assert.Equal("pass", saved.Moves[1].Kind);
            Assert.Equal(59d, saved.Clocks.BlackRemainingSeconds);
            Assert.Equal(52d, saved.Clocks.WhiteRemainingSeconds);
        }

        clock.Advance(600);
        await using var restarted = new ApiFactory(connectionString, clock);
        using var hostAfter = restarted.Browser(hostCookies);
        using var guestAfter = restarted.Browser(guestCookies);
        var currentHost = await OpenSessionAsync(hostAfter, ct);
        Assert.Equal(hostBeforeRestart.Player.PlayerId, currentHost.Player.PlayerId);
        await using var resumedHost = await ConnectAsync(hostAfter, currentHost, ct);
        var paused = await resumedHost.InvokeAsync<OnlineRoomSnapshot>("SyncRoom", saved.RoomCode, ct);
        Assert.Equal(saved.GameId, paused.GameId);
        Assert.Equal(saved.Board.Marbles.OrderBy(p => p.Key), paused.Board.Marbles.OrderBy(p => p.Key));
        Assert.Equal(saved.Moves, paused.Moves);
        Assert.Equal(2d, paused.Clocks.PausedTurnElapsedSeconds);
        Assert.Equal(clock.GetUtcNow().AddSeconds(60), paused.RecoveryExpiresAtUtc);
        Assert.Empty(paused.LegalMoves);
        var blocked = await Assert.ThrowsAsync<HubException>(() => resumedHost.InvokeAsync<OnlineRoomSnapshot>(
            "SubmitMove", saved.RoomCode, saved.LegalMoves[0].Notation, 2, ct));
        Assert.Contains("room_recovering:", blocked.Message);

        clock.Advance(59);
        var currentGuest = await OpenSessionAsync(guestAfter, ct);
        Assert.Equal(saved.WhiteSeat!.PlayerId, currentGuest.Player.PlayerId);
        await using var resumedGuest = await ConnectAsync(guestAfter, currentGuest, ct);
        var resumed = await resumedGuest.InvokeAsync<OnlineRoomSnapshot>("SyncRoom", saved.RoomCode, ct);
        Assert.Null(resumed.RecoveryExpiresAtUtc);
        Assert.Equal(clock.GetUtcNow().AddSeconds(-2), resumed.Clocks.ActiveTurnStartedAtUtc);
        Assert.Equal(saved.LegalMoves.Select(m => m.Notation), resumed.LegalMoves.Select(m => m.Notation));

        await ExecuteSqlAsync(connectionString, "ALTER TABLE \"GameMoves\" ADD CONSTRAINT test_reject_turn CHECK (\"Ply\" <> 3)", ct);
        var move = resumed.LegalMoves[0].Notation;
        await Assert.ThrowsAsync<HubException>(() => resumedHost.InvokeAsync<OnlineRoomSnapshot>("SubmitMove",
            saved.RoomCode, move, 2, ct));
        var afterFailure = await resumedHost.InvokeAsync<OnlineRoomSnapshot>("SyncRoom", saved.RoomCode, ct);
        Assert.Equal(2, afterFailure.Board.TurnNumber);
        Assert.Equal(saved.Moves, afterFailure.Moves);
        await ExecuteSqlAsync(connectionString, "ALTER TABLE \"GameMoves\" DROP CONSTRAINT test_reject_turn", ct);
        var finalMove = await resumedHost.InvokeAsync<OnlineRoomSnapshot>("SubmitMove", saved.RoomCode, move, 2, ct);
        Assert.Equal(3, finalMove.Board.TurnNumber);
        var duplicate = await Assert.ThrowsAsync<HubException>(() => resumedHost.InvokeAsync<OnlineRoomSnapshot>(
            "SubmitMove", saved.RoomCode, move, 2, ct));
        Assert.Contains("turn_mismatch:", duplicate.Message);
        await resumedGuest.InvokeAsync<OnlineRoomSnapshot>("Resign", saved.RoomCode, ct);

        hostAfter.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", currentHost.AccessToken);
        using (var response = await hostAfter.GetAsync("/api/games", ct))
            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        var authUri = new Uri(hostAfter.BaseAddress!, "/api/auth/session");
        var oldSession = Assert.Single(hostCookies.GetCookies(authUri).Cast<Cookie>());
        var priorCookies = new CookieContainer();
        priorCookies.Add(authUri, new Cookie(oldSession.Name, oldSession.Value, oldSession.Path));
        var upgraded = await RegisterAsync(hostAfter, currentHost, "host@example.test", ct);
        Assert.False(upgraded.Player.IsGuest);
        Assert.Equal(hostBeforeRestart.Player.PlayerId, upgraded.Player.PlayerId);
        using (var priorBrowser = restarted.Browser(priorCookies))
        {
            var newGuest = await OpenSessionAsync(priorBrowser, ct);
            Assert.True(newGuest.Player.IsGuest);
            Assert.NotEqual(upgraded.Player.PlayerId, newGuest.Player.PlayerId);
        }
        hostAfter.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", upgraded.AccessToken);

        var history = await hostAfter.GetFromJsonAsync<MatchHistoryPage>("/api/games?limit=1", ct);
        Assert.Equal(saved.GameId, Assert.Single(history!.Matches).GameId);
        var replay = await hostAfter.GetFromJsonAsync<ReplayPage>($"/api/games/{saved.GameId}", ct);
        Assert.Equal(4, replay!.Frames.Count);
        Assert.Equal("pass", replay.Frames[2].Move!.Kind);
        Assert.Equal("resignation", replay.Status.Reason);
        Assert.Equal(finalMove.Board.Marbles.OrderBy(p => p.Key), replay.Frames[^1].Board.Marbles.OrderBy(p => p.Key));
        var tail = await hostAfter.GetFromJsonAsync<ReplayPage>($"/api/games/{saved.GameId}?from=3&count=1", ct);
        Assert.Equal(3, Assert.Single(tail!.Frames).Board.TurnNumber);

        await resumedHost.InvokeAsync<OnlineRoomSnapshot>("RequestRematch", saved.RoomCode, ct);
        var rematch = await resumedGuest.InvokeAsync<OnlineRoomSnapshot>("RequestRematch", saved.RoomCode, ct);
        Assert.NotEqual(saved.GameId, rematch.GameId);
        await resumedHost.InvokeAsync<OnlineRoomSnapshot>("Resign", saved.RoomCode, ct);
        var latestHistory = await hostAfter.GetFromJsonAsync<MatchHistoryPage>("/api/games", ct);
        Assert.Equal(new[] { saved.GameId, rematch.GameId }.Order(), latestHistory!.Matches.Select(m => m.GameId).Order());

        using var outsider = restarted.Browser(new CookieContainer());
        var outsiderSession = await RegisterAsync(outsider, await OpenSessionAsync(outsider, ct), "viewer@example.test", ct);
        outsider.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", outsiderSession.AccessToken);
        var strangerHistory = await outsider.GetFromJsonAsync<MatchHistoryPage>("/api/games", ct);
        Assert.Empty(strangerHistory!.Matches);
        using var forbiddenReplay = await outsider.GetAsync($"/api/games/{saved.GameId}", ct);
        Assert.Equal(HttpStatusCode.NotFound, forbiddenReplay.StatusCode);

        using var newBrowser = restarted.Browser(new CookieContainer());
        using var login = await newBrowser.PostAsJsonAsync("/api/auth/login",
            new { email = "host@example.test", password = "a-long-test-password" }, ct);
        login.EnsureSuccessStatusCode();
        Assert.Equal(upgraded.Player.PlayerId, (await login.Content.ReadFromJsonAsync<BrowserSession>(ct))!.Player.PlayerId);
    }

    private static async Task ExecuteSqlAsync(string connectionString, string sql, CancellationToken ct)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(ct);
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync(ct);
    }

    private static async Task<BrowserSession> OpenSessionAsync(HttpClient http, CancellationToken ct)
    {
        using var response = await http.PostAsync("/api/auth/session", null, ct);
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<BrowserSession>(ct))!;
    }

    private static async Task<BrowserSession> RegisterAsync(HttpClient http, BrowserSession guest, string email,
        CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/auth/register")
        {
            Content = JsonContent.Create(new { email, password = "a-long-test-password" })
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", guest.AccessToken);
        using var response = await http.SendAsync(request, ct);
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<BrowserSession>(ct))!;
    }

    private static async Task<HubConnection> ConnectAsync(HttpClient http, BrowserSession session, CancellationToken ct)
    {
        var hub = new HubConnectionBuilder().WithUrl(new Uri(http.BaseAddress!, "/hubs/game"), options =>
        {
            options.AccessTokenProvider = () => Task.FromResult<string?>(session.AccessToken);
            options.Transports = HttpTransportType.WebSockets;
            options.HttpMessageHandlerFactory = handler =>
            {
                if (handler is HttpClientHandler clientHandler)
                    clientHandler.UseProxy = false;
                return handler;
            };
            options.WebSocketConfiguration = socket => socket.Proxy = null;
        }).Build();
        try
        {
            await hub.StartAsync(ct);
            return hub;
        }
        catch
        {
            await hub.DisposeAsync();
            throw;
        }
    }

    private sealed class ApiFactory : WebApplicationFactory<Program>
    {
        private readonly string connectionString;
        private readonly TestClock clock;

        public ApiFactory(string connectionString, TestClock clock)
        {
            this.connectionString = connectionString;
            this.clock = clock;
            UseKestrel(0);
        }

        protected override IHost CreateHost(IHostBuilder builder)
        {
            builder.ConfigureHostConfiguration(config => config.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["environment"] = "Testing",
                ["ConnectionStrings:Abalone"] = connectionString,
                ["Logging:LogLevel:Default"] = "Warning",
                ["Logging:EventLog:LogLevel:Default"] = "None"
            }));
            return base.CreateHost(builder);
        }

        protected override void ConfigureWebHost(IWebHostBuilder builder) => builder.ConfigureServices(services =>
        {
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton(new OnlineRoomOptions { ClockCheckpointInterval = TimeSpan.FromSeconds(1) });
        });

        public HttpClient Browser(CookieContainer cookies)
        {
            using var client = CreateClient();
            return new HttpClient(new HttpClientHandler { UseProxy = false, CookieContainer = cookies })
                { BaseAddress = client.BaseAddress };
        }
    }

    private sealed record BrowserSession(Profile Player, string AccessToken);
    private sealed record Profile(Guid PlayerId, bool IsGuest, string? Email);

    private sealed class TestClock(DateTimeOffset now) : TimeProvider
    {
        private long ticks = now.UtcTicks;
        public override DateTimeOffset GetUtcNow() => new(Interlocked.Read(ref ticks), TimeSpan.Zero);
        public void Advance(int seconds) => Interlocked.Add(ref ticks, TimeSpan.FromSeconds(seconds).Ticks);
    }
}
