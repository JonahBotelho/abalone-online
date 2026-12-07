using Abalone.Application.Abstractions;
using Abalone.Application.Contracts;
using Microsoft.AspNetCore.SignalR;

namespace Abalone.Api.Hubs;

public sealed class SignalRGameNotifier(IHubContext<GameHub> hubContext) : IGameNotifier
{
    public Task BroadcastRoomUpdatedAsync(OnlineRoomSnapshot snapshot, CancellationToken ct = default) =>
        hubContext.Clients.Group(GameHub.RoomGroup(snapshot.RoomCode)).SendAsync("RoomUpdated", snapshot, ct);
}
