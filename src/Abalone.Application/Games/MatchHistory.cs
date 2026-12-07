using Abalone.Application.Abstractions;
using Abalone.Application.Contracts;
using Abalone.Engine;
using Abalone.Engine.Board;

namespace Abalone.Application.Games;

public sealed class MatchHistory(IOnlineGameStore store)
{
    public async Task<MatchHistoryPage> ListAsync(Guid playerId, int offset, int limit, CancellationToken ct)
    {
        var matches = await store.ListFinishedAsync(playerId, offset, limit + 1, ct);
        return new(matches.Take(limit).ToArray(), matches.Count > limit ? offset + limit : null);
    }

    public async Task<ReplayPage?> ReplayAsync(Guid playerId, Guid gameId, int from, int count, CancellationToken ct)
    {
        var room = await store.FindFinishedAsync(playerId, gameId, ct);
        if (room is null)
            return null;

        var game = new GameState(Openings.CreateBoard(room.BoardType), new(room.Settings.MoveLimit));
        var frames = new List<ReplayFrame>(count);
        if (from == 0)
            frames.Add(new(OnlineRoom.ToBoardDto(game.Board), null));
        foreach (var move in room.Moves.Take(from + count - 1))
        {
            OnlineRoom.ApplyRecordedTurn(game, move);
            if (move.Ply >= from)
                frames.Add(new(OnlineRoom.ToBoardDto(game.Board), move));
        }

        return new(gameId, OnlineRoom.ToToken(room.BoardType), room.BlackSeat!.DisplayName,
            room.WhiteSeat!.DisplayName, OnlineRoom.ToStatusDto(room.Outcome), room.Moves.Length, frames);
    }
}
