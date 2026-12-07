using Abalone.Application.Abstractions;
using Abalone.Application.Contracts;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Abalone.Infrastructure.Persistence;

public sealed class RankedPlayerStore(IDbContextFactory<AbaloneDbContext> database) : IRankedPlayerStore
{
    public async Task<QueuePlayer?> GetQueuePlayerAsync(Guid playerId, CancellationToken ct)
    {
        await using var db = await database.CreateDbContextAsync(ct);
        return await db.Users.Where(p => p.Id == playerId)
            .Select(p => new QueuePlayer(p.PasswordHash != null, p.PublicUsername, p.Rating)).SingleOrDefaultAsync(ct);
    }

    public async Task<RankedPlayer> ChooseUsernameAsync(Guid playerId, string username, CancellationToken ct)
    {
        var name = username?.Trim() ?? "";
        if (name.Length is < 3 or > 24 || !name.All(c => char.IsAsciiLetterOrDigit(c) || c == '_'))
            throw new OnlineRoomException(400, "invalid_username", "Use 3–24 letters, numbers, or underscores.");
        var normalized = name.ToUpperInvariant();
        await using var db = await database.CreateDbContextAsync(ct);
        try
        {
            await db.Users.Where(p => p.Id == playerId && p.PasswordHash != null && p.PublicUsername == null)
                .ExecuteUpdateAsync(p => p.SetProperty(u => u.PublicUsername, name)
                    .SetProperty(u => u.NormalizedPublicUsername, normalized), ct);
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            throw new OnlineRoomException(409, "username_taken", "That username is already taken.");
        }

        var current = await db.Users.AsNoTracking().SingleOrDefaultAsync(p => p.Id == playerId, ct);
        if (current?.PasswordHash is null)
            throw new OnlineRoomException(403, "account_required", "Sign in to choose a username.");
        if (current.NormalizedPublicUsername != normalized)
            throw new OnlineRoomException(409, "username_exists", "This account already has a public username.");
        return ToPublic(current);
    }

    public async Task<LeaderboardPage> LeaderboardAsync(int offset, int limit, CancellationToken ct)
    {
        await using var db = await database.CreateDbContextAsync(ct);
        var page = await db.Users.AsNoTracking().Where(p => p.PublicUsername != null &&
                (p.RankedWins > 0 || p.RankedDraws > 0 || p.RankedLosses > 0))
            .OrderByDescending(p => p.Rating).ThenBy(p => p.NormalizedPublicUsername)
            .Skip(offset).Take(limit + 1)
            .Select(p => new RankedPlayer(p.PublicUsername!, p.Rating, p.RankedWins, p.RankedDraws, p.RankedLosses))
            .ToListAsync(ct);
        return new(page.Take(limit).ToArray(), offset, page.Count > limit ? offset + limit : null);
    }

    public async Task<RankedProfile?> FindProfileAsync(string username, CancellationToken ct)
    {
        var normalized = username.ToUpperInvariant();
        await using var db = await database.CreateDbContextAsync(ct);
        var player = await db.Users.AsNoTracking().SingleOrDefaultAsync(p => p.NormalizedPublicUsername == normalized, ct);
        if (player is null)
            return null;
        var history = await db.GameRatings.Where(r => r.PlayerId == player.Id)
            .OrderByDescending(r => r.AtUtc).ThenByDescending(r => r.GameId).Take(20)
            .Select(r => new RatingChange(r.Before, r.After, r.AtUtc)).ToArrayAsync(ct);
        return new(ToPublic(player), history);
    }

    private static RankedPlayer ToPublic(PlayerEntity player) => new(player.PublicUsername!, player.Rating,
        player.RankedWins, player.RankedDraws, player.RankedLosses);
}
