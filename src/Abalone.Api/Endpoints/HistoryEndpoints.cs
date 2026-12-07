using Abalone.Api.Auth;
using Abalone.Application.Games;

namespace Abalone.Api.Endpoints;

public static class HistoryEndpoints
{
    public static void MapHistoryEndpoints(this IEndpointRouteBuilder app)
    {
        var games = app.MapGroup("/api/games").RequireAuthorization(PlayerTokens.AccountPolicy);
        games.MapGet("", ListAsync);
        games.MapGet("/{gameId:guid}", ReplayAsync);
    }

    private static async Task<IResult> ListAsync(HttpContext http, MatchHistory history,
        int offset = 0, int limit = 20, CancellationToken ct = default)
    {
        if (offset is < 0 or > int.MaxValue - 100 || limit is < 1 or > 100)
            return Results.BadRequest();
        http.Response.Headers.CacheControl = "no-store";
        return Results.Ok(await history.ListAsync(PlayerTokens.PlayerId(http.User), offset, limit, ct));
    }

    private static async Task<IResult> ReplayAsync(Guid gameId, HttpContext http, MatchHistory history,
        int from = 0, int count = 32, CancellationToken ct = default)
    {
        if (from is < 0 or > int.MaxValue - 100 || count is < 1 or > 100)
            return Results.BadRequest();
        http.Response.Headers.CacheControl = "no-store";
        var replay = await history.ReplayAsync(PlayerTokens.PlayerId(http.User), gameId, from, count, ct);
        return replay is null ? Results.NotFound() : Results.Ok(replay);
    }
}
