using System.Text.Json;
using Abalone.Application.Abstractions;
using Abalone.Application.Contracts;
using Abalone.Engine;
using Microsoft.EntityFrameworkCore;

namespace Abalone.Infrastructure.Persistence;

public sealed class PostgresGameStore(IDbContextFactory<AbaloneDbContext> database) : IOnlineGameStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public async Task<IReadOnlyList<StoredRoom>> LoadRoomsAsync(CancellationToken ct)
    {
        await using var db = await database.CreateDbContextAsync(ct);
        var games = await db.Rooms.AsNoTracking().Join(db.Games, r => r.GameId, g => g.Id, (_, g) => g)
            .ToListAsync(ct);
        var result = new List<StoredRoom>(games.Count);
        foreach (var game in games)
            result.Add(await ReadWithMovesAsync(db, game, ct));
        return result;
    }

    public async Task<StoredRoom?> LoadRoomAsync(string code, CancellationToken ct)
    {
        await using var db = await database.CreateDbContextAsync(ct);
        var game = await db.Rooms.AsNoTracking().Where(r => r.Code == code)
            .Join(db.Games, r => r.GameId, g => g.Id, (_, g) => g).SingleOrDefaultAsync(ct);
        return game is null ? null : await ReadWithMovesAsync(db, game, ct);
    }

    public async Task SaveAsync(StoredRoom state, bool removeRoom, CancellationToken ct)
    {
        await using var db = await database.CreateDbContextAsync(ct);
        var room = await db.Rooms.FindAsync([state.Code], ct);
        var game = await db.Games.FindAsync([state.GameId], ct);
        var stateJson = JsonSerializer.Serialize(state with { Moves = [] }, Json);
        if (game is null)
        {
            game = new GameEntity { Id = state.GameId, State = stateJson };
            db.Games.Add(game);
        }
        if (game.MoveCount > state.Moves.Length)
            throw new InvalidOperationException("A saved game cannot lose committed turns.");

        foreach (var move in state.Moves.AsSpan(game.MoveCount))
        {
            db.Moves.Add(new GameMoveEntity
            {
                GameId = game.Id,
                Ply = move.Ply,
                Side = move.Side,
                Notation = move.Notation,
                Kind = move.Kind,
                DurationSeconds = move.DurationSeconds
            });
        }
        game.MoveCount = state.Moves.Length;
        game.State = stateJson;
        game.BlackPlayerId = state.BlackSeat?.PlayerId;
        game.WhitePlayerId = state.WhiteSeat?.PlayerId;
        if (state.Phase == "finished")
            game.FinishedAtUtc ??= state.LastUpdatedAtUtc;

        if (removeRoom)
        {
            if (room is not null)
                db.Rooms.Remove(room);
        }
        else if (room is null)
            db.Rooms.Add(new OnlineRoomEntity { Code = state.Code, GameId = game.Id });
        else
            room.GameId = game.Id;

        await db.SaveChangesAsync(ct);
    }

    public async Task RemoveRoomAsync(string code, Guid gameId, CancellationToken ct)
    {
        await using var db = await database.CreateDbContextAsync(ct);
        await db.Rooms.Where(r => r.Code == code && r.GameId == gameId).ExecuteDeleteAsync(ct);
    }

    public async Task<IReadOnlyList<MatchHistoryItem>> ListFinishedAsync(Guid playerId, int offset, int limit,
        CancellationToken ct)
    {
        await using var db = await database.CreateDbContextAsync(ct);
        var games = await FinishedForPlayer(db, playerId)
            .OrderByDescending(g => g.FinishedAtUtc).ThenByDescending(g => g.Id)
            .Skip(offset).Take(limit).ToListAsync(ct);
        return games.Select(game =>
        {
            var room = Deserialize(game);
            return new MatchHistoryItem(game.Id, Token(room.BoardType), room.BlackSeat!.DisplayName,
                room.WhiteSeat!.DisplayName, game.BlackPlayerId == playerId ? "black" : "white",
                Status(room.Outcome), game.FinishedAtUtc!.Value, game.MoveCount);
        }).ToArray();
    }

    public async Task<StoredRoom?> FindFinishedAsync(Guid playerId, Guid gameId, CancellationToken ct)
    {
        await using var db = await database.CreateDbContextAsync(ct);
        var game = await FinishedForPlayer(db, playerId).SingleOrDefaultAsync(g => g.Id == gameId, ct);
        return game is null ? null : await ReadWithMovesAsync(db, game, ct);
    }

    private static IQueryable<GameEntity> FinishedForPlayer(AbaloneDbContext db, Guid playerId) =>
        db.Games.AsNoTracking().Where(g => g.FinishedAtUtc != null &&
            (g.BlackPlayerId == playerId || g.WhitePlayerId == playerId));

    private static async Task<StoredRoom> ReadWithMovesAsync(AbaloneDbContext db, GameEntity game,
        CancellationToken ct)
    {
        var moves = await db.Moves.AsNoTracking().Where(m => m.GameId == game.Id && m.Ply <= game.MoveCount)
            .OrderBy(m => m.Ply).Select(m => new MoveRecordDto(m.Ply, m.Side, m.Notation, m.Kind, m.DurationSeconds))
            .ToArrayAsync(ct);
        return Deserialize(game) with { Moves = moves };
    }

    private static StoredRoom Deserialize(GameEntity game) => JsonSerializer.Deserialize<StoredRoom>(game.State, Json)
        ?? throw new InvalidOperationException($"Game {game.Id} has no saved state.");

    private static string Token<T>(T value) where T : struct, Enum =>
        JsonNamingPolicy.SnakeCaseLower.ConvertName(value.ToString());

    private static GameStatusDto Status(GameOutcome outcome) => new(Token(outcome.Status), Token(outcome.Reason),
        outcome.Status == GameStatus.BlackWon ? "black" : outcome.Status == GameStatus.WhiteWon ? "white" : null);
}
