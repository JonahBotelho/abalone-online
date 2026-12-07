using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Abalone.Api.Auth;
using Abalone.Application.Contracts;
using Microsoft.AspNetCore.Builder;
using Microsoft.IdentityModel.Tokens;

namespace Abalone.Api.Tests;

public sealed class GameHubAndRoomEndpointTests : IAsyncLifetime
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private const string SigningKey = "integration-testing-key-for-signed-abalone-identities";
    private readonly CancellationTokenSource deadline = new(TimeSpan.FromSeconds(15));
    private readonly WebApplication app = Program.BuildApplication([
        "--urls=http://127.0.0.1:0",
        "--environment=Testing",
        $"--Auth:SigningKey={SigningKey}",
        "--Logging:LogLevel:Default=Warning",
        "--Logging:EventLog:LogLevel:Default=None",
        "--Cors:AllowedOrigins:0=https://frontend.example"
    ]);
    private HttpClient http = null!;
    private CancellationToken TestToken => deadline.Token;

    public async Task InitializeAsync()
    {
        await app.StartAsync(TestToken);
        http = new HttpClient(new HttpClientHandler { UseProxy = false }) { BaseAddress = new Uri(app.Urls.Single()) };
    }

    public async Task DisposeAsync()
    {
        http?.Dispose();
        deadline.Dispose();
        try
        {
            await app.StopAsync();
        }
        finally
        {
            await app.DisposeAsync();
        }
    }

    [Fact]
    public async Task RoomRestAndHubMethodsShareStateAndBroadcastToMembers()
    {
        var ct = TestToken;
        var hostId = Guid.NewGuid();
        var guestId = Guid.NewGuid();
        using var host = await SignalRSocket.ConnectAsync(http, hostId, ct);
        using var guest = await SignalRSocket.ConnectAsync(http, guestId, ct);

        using var missing = await http.GetAsync("/api/rooms/missing", ct);
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal(new ErrorResponse("room_not_found", "The room was not found."),
            await missing.Content.ReadFromJsonAsync<ErrorResponse>(ct));

        var created = await host.InvokeRoomAsync("CreateRoom", new CreateRoomRequest("Host"));
        var code = created.RoomCode;
        var normalizedByServer = $" {code.ToLowerInvariant()} ";
        Assert.Equal("waiting", created.Phase);
        Assert.Equal(hostId, created.BlackSeat?.PlayerId);

        using var room = await http.GetAsync($"/api/rooms/{code.ToLowerInvariant()}", ct);
        Assert.Equal(HttpStatusCode.OK, room.StatusCode);
        var summary = await room.Content.ReadFromJsonAsync<JsonElement>(ct);
        Assert.Equal(code, summary.GetProperty("roomCode").GetString());
        Assert.Equal("waiting", summary.GetProperty("phase").GetString());
        Assert.True(summary.GetProperty("hasOpenSeat").GetBoolean());
        Assert.Equal("Host", summary.GetProperty("hostDisplayName").GetString());

        var denied = await guest.InvokeAsync("SyncRoom", normalizedByServer);
        Assert.Contains("not_seated:You do not have a seat in this room.", denied.GetProperty("error").GetString());
        var joined = await guest.InvokeRoomAsync("JoinRoom", normalizedByServer, "Guest");
        Assert.Equal("playing", joined.Phase);
        Assert.Equal(guestId, joined.WhiteSeat?.PlayerId);
        Assert.Empty(guest.PendingUpdates);
        Assert.Equal(guestId, (await host.ReadRoomUpdateAsync()).WhiteSeat?.PlayerId);

        var synced = await host.InvokeRoomAsync("SyncRoom", normalizedByServer);
        var move = synced.LegalMoves[0];
        var moved = await host.InvokeRoomAsync("SubmitMove", code, move.Notation, synced.Board.TurnNumber);
        Assert.Equal(1, moved.Board.TurnNumber);
        Assert.Equal(move.Notation, Assert.Single((await guest.ReadRoomUpdateAsync()).Moves).Notation);
        var stale = await host.InvokeAsync("SubmitMove", code, move.Notation, synced.Board.TurnNumber);
        Assert.Contains("turn_mismatch:The expected turn number does not match the current turn.",
            stale.GetProperty("error").GetString());

        var offered = await guest.InvokeRoomAsync("OfferDraw", code);
        Assert.Equal(guestId, offered.PendingDrawOffer?.OfferedByPlayerId);
        var declined = await host.InvokeRoomAsync("RespondDraw", code, false);
        Assert.Null(declined.PendingDrawOffer);
        Assert.Equal("playing", declined.Phase);
        await guest.InvokeRoomAsync("OfferDraw", code);
        var drawn = await host.InvokeRoomAsync("RespondDraw", code, true);
        Assert.Equal("draw_agreed", drawn.Status.Reason);

        var ready = await host.InvokeRoomAsync("RequestRematch", code);
        Assert.Equal(hostId, Assert.Single(ready.RematchReadyPlayerIds));
        var rematch = await guest.InvokeRoomAsync("RequestRematch", code);
        Assert.NotEqual(created.GameId, rematch.GameId);
        Assert.Equal("playing", rematch.Phase);
        Assert.Equal(guestId, rematch.BlackSeat?.PlayerId);

        var left = await guest.InvokeAsync("LeaveRoom", normalizedByServer);
        Assert.False(left.TryGetProperty("error", out _));
        guest.PendingUpdates.Clear();
        var resigned = await host.InvokeRoomAsync("Resign", code);
        Assert.Equal("black_won", resigned.Status.State);
        Assert.Equal("resignation", resigned.Status.Reason);
        var afterLeave = await guest.InvokeRoomAsync("SyncRoom", code);
        Assert.Equal(resigned.Status, afterLeave.Status);
        Assert.Empty(guest.PendingUpdates);

        var waiting = await host.InvokeRoomAsync("CreateRoom", new CreateRoomRequest("Host"));
        var cancelled = await host.InvokeRoomAsync("CancelRoom", waiting.RoomCode);
        Assert.Equal("cancelled", cancelled.Phase);
    }

    [Fact]
    public async Task LastTabDisconnectsSeatFromRoomJoinedInAnotherTabAndSyncReconnectsIt()
    {
        var ct = TestToken;
        var hostId = Guid.NewGuid();
        using var firstTab = await SignalRSocket.ConnectAsync(http, hostId, ct);
        using var lastTab = await SignalRSocket.ConnectAsync(http, hostId, ct);
        using var guest = await SignalRSocket.ConnectAsync(http, Guid.NewGuid(), ct);
        var room = await firstTab.InvokeRoomAsync("CreateRoom", new CreateRoomRequest("Host"));
        await guest.InvokeRoomAsync("JoinRoom", room.RoomCode, "Guest");
        await lastTab.InvokeRoomAsync("CreateRoom", new CreateRoomRequest("Host"));

        await firstTab.CloseAsync();
        Assert.True((await guest.InvokeRoomAsync("SyncRoom", room.RoomCode)).BlackSeat?.IsConnected);
        Assert.Empty(guest.PendingUpdates);
        await lastTab.CloseAsync();

        var disconnected = await guest.ReadRoomUpdateAsync();
        Assert.Equal(room.RoomCode, disconnected.RoomCode);
        Assert.False(disconnected.BlackSeat?.IsConnected);
        Assert.NotNull(disconnected.BlackSeat?.GraceExpiresAtUtc);
        Assert.Single(disconnected.Events, entry => entry.Message.StartsWith("Host disconnected", StringComparison.Ordinal));
        Assert.DoesNotContain(disconnected.Events, entry => entry.Message == "Host reconnected");

        using var reconnected = await SignalRSocket.ConnectAsync(http, hostId, ct);
        var synced = await reconnected.InvokeRoomAsync("SyncRoom", room.RoomCode);
        Assert.True(synced.BlackSeat?.IsConnected);
        Assert.Null(synced.BlackSeat?.GraceExpiresAtUtc);
        Assert.True((await guest.ReadRoomUpdateAsync()).BlackSeat?.IsConnected);
    }

    [Fact]
    public async Task WorkerBroadcastsTurnTimeoutWithoutAClientInvocation()
    {
        var ct = TestToken;
        using var host = await SignalRSocket.ConnectAsync(http, Guid.NewGuid(), ct);
        using var guest = await SignalRSocket.ConnectAsync(http, Guid.NewGuid(), ct);
        var room = await host.InvokeRoomAsync("CreateRoom", new CreateRoomRequest("Host", TimePerPlayerSeconds: 1));
        await guest.InvokeRoomAsync("JoinRoom", room.RoomCode, "Guest");
        Assert.Equal("playing", (await host.ReadRoomUpdateAsync()).Phase);

        var timedOut = await host.ReadRoomUpdateAsync();
        Assert.Equal("finished", timedOut.Phase);
        Assert.Equal(new GameStatusDto("white_won", "timeout", "white"), timedOut.Status);
        Assert.Equal(0, timedOut.Board.TurnNumber);
        Assert.Empty(timedOut.LegalMoves);
    }

    [Fact]
    public async Task NegotiationCorsAllowsCredentialsFromDefaultAndConfiguredOrigins()
    {
        foreach (var origin in new[] { "http://localhost:5173", "http://127.0.0.1:5173", "https://frontend.example" })
        {
            using var preflight = new HttpRequestMessage(HttpMethod.Options, "/hubs/game/negotiate");
            preflight.Headers.Add("Origin", origin);
            preflight.Headers.Add("Access-Control-Request-Method", "POST");
            preflight.Headers.Add("Access-Control-Request-Headers", "content-type");
            using var response = await http.SendAsync(preflight, TestToken);

            Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
            Assert.Equal(origin, Assert.Single(response.Headers.GetValues("Access-Control-Allow-Origin")));
            Assert.Equal("true", Assert.Single(response.Headers.GetValues("Access-Control-Allow-Credentials")));
        }
    }

    [Fact]
    public async Task NegotiationRejectsUnsignedPlayerIds()
    {
        using var response = await http.PostAsync($"/hubs/game/negotiate?negotiateVersion=1&playerId={Guid.NewGuid()}",
            null, TestToken);
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    private sealed class SignalRSocket(CancellationToken ct) : IDisposable
    {
        private const char RecordSeparator = '\u001e';
        private readonly ClientWebSocket socket = new();
        private readonly Queue<JsonElement> messages = new();
        private int invocationNumber;

        public Queue<OnlineRoomSnapshot> PendingUpdates { get; } = new();

        public static Task<SignalRSocket> ConnectAsync(HttpClient http, Guid playerId, CancellationToken ct) =>
            ConnectAsync(http, new PlayerTokens(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(SigningKey)))
                .Issue(playerId, registered: false), ct);

        public static async Task<SignalRSocket> ConnectAsync(HttpClient http, string accessToken, CancellationToken ct)
        {
            var hub = "/hubs/game";
            using var request = new HttpRequestMessage(HttpMethod.Post, $"{hub}/negotiate?negotiateVersion=1");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            using var negotiation = await http.SendAsync(request, ct);
            negotiation.EnsureSuccessStatusCode();
            var payload = await negotiation.Content.ReadFromJsonAsync<JsonElement>(ct);
            var token = Uri.EscapeDataString(payload.GetProperty("connectionToken").GetString()!);
            var url = new UriBuilder(new Uri(http.BaseAddress!, hub))
            {
                Scheme = "ws",
                Query = $"id={token}&access_token={Uri.EscapeDataString(accessToken)}"
            };

            var client = new SignalRSocket(ct);
            client.socket.Options.Proxy = null;
            try
            {
                await client.socket.ConnectAsync(url.Uri, ct);
                await client.SendAsync(new { protocol = "json", version = 1 });
                var handshake = await client.ReadAsync();
                Assert.Empty(handshake.EnumerateObject());
                return client;
            }
            catch
            {
                client.Dispose();
                throw;
            }
        }

        public async Task<OnlineRoomSnapshot> InvokeRoomAsync(string target, params object[] arguments)
        {
            var completion = await InvokeAsync(target, arguments);
            Assert.False(completion.TryGetProperty("error", out var error), error.ToString());
            return ReadSnapshot(completion.GetProperty("result"));
        }

        public async Task<JsonElement> InvokeAsync(string target, params object[] arguments)
        {
            var invocationId = (++invocationNumber).ToString();
            await SendAsync(new { type = 1, invocationId, target, arguments });
            while (true)
            {
                var message = await ReadAsync();
                switch (message.GetProperty("type").GetInt32())
                {
                    case 1:
                        PendingUpdates.Enqueue(ReadUpdate(message));
                        break;
                    case 3:
                        Assert.Equal(invocationId, message.GetProperty("invocationId").GetString());
                        return message;
                    case 6:
                        break; // SignalR keep-alive ping.
                    default:
                        throw new InvalidOperationException($"Unexpected SignalR message: {message}");
                }
            }
        }

        public async Task<OnlineRoomSnapshot> ReadRoomUpdateAsync()
        {
            if (PendingUpdates.TryDequeue(out var pending))
                return pending;

            JsonElement message;
            do
            {
                message = await ReadAsync();
            }
            while (message.GetProperty("type").GetInt32() == 6);

            Assert.Equal(1, message.GetProperty("type").GetInt32());
            return ReadUpdate(message);
        }

        public Task CloseAsync() => socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "", ct);

        public void Dispose() => socket.Dispose();

        private static OnlineRoomSnapshot ReadUpdate(JsonElement message)
        {
            Assert.Equal("RoomUpdated", message.GetProperty("target").GetString());
            return ReadSnapshot(Assert.Single(message.GetProperty("arguments").EnumerateArray()));
        }

        private static OnlineRoomSnapshot ReadSnapshot(JsonElement payload)
        {
            Assert.True(payload.TryGetProperty("roomCode", out _));
            Assert.True(payload.GetProperty("board").TryGetProperty("turnNumber", out _));
            return payload.Deserialize<OnlineRoomSnapshot>(JsonOptions)!;
        }

        private Task SendAsync(object message)
        {
            var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(message, JsonOptions) + RecordSeparator);
            return socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, ct);
        }

        public async Task<JsonElement> ReadAsync()
        {
            if (messages.TryDequeue(out var pending))
                return pending;

            using var payload = new MemoryStream();
            var buffer = new byte[4096];
            WebSocketReceiveResult received;
            do
            {
                received = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), ct);
                Assert.Equal(WebSocketMessageType.Text, received.MessageType);
                payload.Write(buffer, 0, received.Count);
            }
            while (!received.EndOfMessage);

            var text = Encoding.UTF8.GetString(payload.GetBuffer(), 0, (int)payload.Length);
            foreach (var frame in text.Split(RecordSeparator, StringSplitOptions.RemoveEmptyEntries))
            {
                using var document = JsonDocument.Parse(frame);
                messages.Enqueue(document.RootElement.Clone());
            }

            return messages.Dequeue();
        }
    }
}
