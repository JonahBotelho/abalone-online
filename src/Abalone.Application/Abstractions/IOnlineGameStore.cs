using Abalone.Application.Contracts;

namespace Abalone.Application.Abstractions;

public interface IOnlineGameStore
{
    Task<IReadOnlyList<StoredRoom>> LoadRoomsAsync(CancellationToken ct);
    Task<StoredRoom?> LoadRoomAsync(string code, CancellationToken ct);
    Task<StoredRoom?> LoadAssignedRoomAsync(Guid gameId, CancellationToken ct);
    Task SaveAsync(StoredRoom state, bool removeRoom, CancellationToken ct);
    Task RemoveRoomAsync(string code, Guid gameId, CancellationToken ct);
    Task<IReadOnlyList<MatchHistoryItem>> ListFinishedAsync(Guid playerId, int offset, int limit, CancellationToken ct);
    Task<StoredRoom?> FindFinishedAsync(Guid playerId, Guid gameId, CancellationToken ct);
}
