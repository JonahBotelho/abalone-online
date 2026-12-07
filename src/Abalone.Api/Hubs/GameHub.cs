using Abalone.Api.Auth;
using Abalone.Application.Abstractions;
using Abalone.Application.Contracts;
using Abalone.Application.Games;
using Microsoft.AspNetCore.SignalR;

namespace Abalone.Api.Hubs;

public sealed class GameHub(OnlineRoomManager manager, IConnectionTracker tracker, MatchmakingQueue? queue = null) : Hub
{
    public static string RoomGroup(string roomCode) => $"room:{roomCode.Trim().ToUpperInvariant()}";
    public static string PlayerGroup(Guid playerId) => $"player:{playerId:N}";

    public override async Task OnConnectedAsync()
    {
        var playerId = GetPlayerId();
        tracker.AddConnection(playerId, Context.ConnectionId);
        await Groups.AddToGroupAsync(Context.ConnectionId, PlayerGroup(playerId));
        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        if (tracker.RemoveConnection(Context.ConnectionId, out var playerId, out var roomCodes))
        {
            foreach (var roomCode in roomCodes)
                await manager.HandlePlayerDisconnectedAsync(roomCode, playerId);
        }

        await base.OnDisconnectedAsync(exception);
    }

    public Task<OnlineRoomSnapshot> CreateRoom(CreateRoomRequest request) => InvokeRoomAsync(async (playerId, ct) =>
    {
        var snapshot = await manager.CreateRoomAsync(playerId, request, ct);
        await SubscribeToRoomAsync(snapshot.RoomCode);
        return snapshot;
    });

    public Task<OnlineRoomSnapshot> JoinRoom(string roomCode, string displayName) => InvokeRoomAsync(async (playerId, ct) =>
    {
        var snapshot = await manager.JoinRoomAsync(roomCode, playerId, displayName, ct);
        await SubscribeToRoomAsync(snapshot.RoomCode);
        return snapshot;
    });

    public Task<OnlineRoomSnapshot> SyncRoom(string roomCode) => InvokeRoomAsync(async (playerId, ct) =>
    {
        await manager.EnsurePlayerSeatedAsync(roomCode, playerId, ct);
        await SubscribeToRoomAsync(roomCode);
        return await manager.SyncRoomAsync(roomCode, playerId, ct);
    });

    public Task<OnlineRoomSnapshot> SubmitMove(string roomCode, string notation, int expectedTurnNumber) =>
        InvokeRoomAsync((playerId, ct) => manager.SubmitMoveAsync(roomCode, playerId, notation, expectedTurnNumber, ct));

    public Task<OnlineRoomSnapshot> OfferDraw(string roomCode) =>
        InvokeRoomAsync((playerId, ct) => manager.OfferDrawAsync(roomCode, playerId, ct));

    public Task<OnlineRoomSnapshot> RespondDraw(string roomCode, bool accept) =>
        InvokeRoomAsync((playerId, ct) => manager.RespondDrawAsync(roomCode, playerId, accept, ct));

    public Task<OnlineRoomSnapshot> Resign(string roomCode) =>
        InvokeRoomAsync((playerId, ct) => manager.ResignAsync(roomCode, playerId, ct));

    public Task<OnlineRoomSnapshot> CancelRoom(string roomCode) =>
        InvokeRoomAsync((playerId, ct) => manager.CancelRoomAsync(roomCode, playerId, ct));

    public Task<OnlineRoomSnapshot> RequestRematch(string roomCode) =>
        InvokeRoomAsync((playerId, ct) => manager.RequestRematchAsync(roomCode, playerId, ct));

    public Task<QueueStatus> JoinQueue(string mode, string? displayName) => InvokeRoomAsync((playerId, ct) =>
        GetQueue().JoinAsync(playerId, Context.User!.HasClaim("account", "true"), mode, displayName, ct));

    public Task<QueueStatus> QueueStatus() => InvokeRoomAsync((playerId, ct) =>
        GetQueue().GetStatusAsync(playerId, cancel: false, ct));

    public Task<QueueStatus> CancelQueue() => InvokeRoomAsync((playerId, ct) =>
        GetQueue().GetStatusAsync(playerId, cancel: true, ct));

    private MatchmakingQueue GetQueue() => queue ?? throw new HubException("queue_unavailable:Matchmaking is unavailable.");

    public async Task LeaveRoom(string roomCode)
    {
        GetPlayerId();
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, RoomGroup(roomCode));
        tracker.LeaveRoom(Context.ConnectionId, roomCode);
    }

    private Guid GetPlayerId() => PlayerTokens.PlayerId(Context.User!);

    private async Task SubscribeToRoomAsync(string roomCode)
    {
        await Groups.AddToGroupAsync(Context.ConnectionId, RoomGroup(roomCode));
        tracker.JoinRoom(Context.ConnectionId, roomCode);
    }

    private async Task<TResult> InvokeRoomAsync<TResult>(Func<Guid, CancellationToken, Task<TResult>> operation)
    {
        try
        {
            return await operation(GetPlayerId(), Context.ConnectionAborted);
        }
        catch (OnlineRoomException ex)
        {
            throw new HubException($"{ex.Code}:{ex.Message}");
        }
    }
}
