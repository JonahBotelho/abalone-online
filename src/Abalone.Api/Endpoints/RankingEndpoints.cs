using Abalone.Api.Auth;
using Abalone.Application.Abstractions;
using Abalone.Application.Contracts;

namespace Abalone.Api.Endpoints;

public static class RankingEndpoints
{
    private sealed record UsernameRequest(string Username);

    public static void MapRankingEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/rankings", ListAsync);
        app.MapGet("/api/rankings/players/{username}", ProfileAsync);
        app.MapPut("/api/rankings/me", ChooseUsernameAsync).RequireAuthorization(PlayerTokens.AccountPolicy);
    }

    private static async Task<IResult> ListAsync(IRankedPlayerStore players, int offset = 0, int limit = 20,
        CancellationToken ct = default)
    {
        if (offset is < 0 or > int.MaxValue - 100 || limit is < 1 or > 100)
            return Results.BadRequest();
        return Results.Ok(await players.LeaderboardAsync(offset, limit, ct));
    }

    private static async Task<IResult> ProfileAsync(string username, IRankedPlayerStore players, CancellationToken ct)
    {
        if (username.Length is < 3 or > 24)
            return Results.NotFound();
        var profile = await players.FindProfileAsync(username, ct);
        return profile is null ? Results.NotFound() : Results.Ok(profile);
    }

    private static async Task<IResult> ChooseUsernameAsync(UsernameRequest request, HttpContext http,
        IRankedPlayerStore players, CancellationToken ct)
    {
        try
        {
            return Results.Ok(await players.ChooseUsernameAsync(PlayerTokens.PlayerId(http.User), request.Username, ct));
        }
        catch (OnlineRoomException ex)
        {
            return Results.Json(new ErrorResponse(ex.Code, ex.Message), statusCode: ex.StatusCode);
        }
    }
}
