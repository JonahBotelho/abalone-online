using Abalone.Application.Contracts;

namespace Abalone.Application.Abstractions;

public interface IGameNotifier
{
    Task BroadcastRoomUpdatedAsync(OnlineRoomSnapshot snapshot, CancellationToken ct = default);
}
