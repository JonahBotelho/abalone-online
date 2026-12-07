using Abalone.Application.Contracts;

namespace Abalone.Application.Abstractions;

public interface IRankedPlayerStore
{
    Task<QueuePlayer?> GetQueuePlayerAsync(Guid playerId, CancellationToken ct);
    Task<RankedPlayer> ChooseUsernameAsync(Guid playerId, string username, CancellationToken ct);
    Task<LeaderboardPage> LeaderboardAsync(int offset, int limit, CancellationToken ct);
    Task<RankedProfile?> FindProfileAsync(string username, CancellationToken ct);
}

public interface IMatchmakingNotifier
{
    Task QueueChangedAsync(Guid playerId);
}
