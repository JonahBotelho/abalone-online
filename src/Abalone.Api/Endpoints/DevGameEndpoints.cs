using Abalone.Api.Contracts;
using Abalone.Api.DevPassAndPlay;

namespace Abalone.Api.Endpoints;

public static class DevGameEndpoints
{
    public static void MapDevGameEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/health", () => Results.Ok(new { status = "ok" }));

        var dev = endpoints.MapGroup("/api/dev").AddEndpointFilter(MapGameErrorsAsync);
        dev.MapGet("/openings/{boardType}", (string boardType, DevGameStore store) =>
            Results.Ok(store.GetOpeningPreview(boardType)));

        var games = dev.MapGroup("/games");
        games.MapPost("", (CreateDevGameRequest request, DevGameStore store) =>
        {
            var game = store.CreateGame(request);
            return Results.Created($"/api/dev/games/{game.GameId}", game);
        });

        var match = games.MapGroup("/{gameId:guid}");
        match.MapGet("", async (Guid gameId, DevGameStore store, CancellationToken ct) =>
            Results.Ok(await store.GetGameAsync(gameId, ct)));
        match.MapPost("/moves", async (Guid gameId, SubmitMoveRequest request, DevGameStore store, CancellationToken ct) =>
            Results.Ok(await store.SubmitMoveAsync(gameId, request, ct)));
        match.MapPost("/resign", async (Guid gameId, ResignRequest? request, DevGameStore store, CancellationToken ct) =>
            Results.Ok(await store.ResignAsync(gameId, request?.Player, ct)));
        match.MapPost("/draw", async (Guid gameId, DevGameStore store, CancellationToken ct) =>
            Results.Ok(await store.AgreeDrawAsync(gameId, ct)));
    }

    private static async ValueTask<object?> MapGameErrorsAsync(EndpointFilterInvocationContext context,
        EndpointFilterDelegate next)
    {
        try
        {
            return await next(context);
        }
        catch (DevGameException error)
        {
            return Results.Json(new ErrorResponse(error.Code, error.Message), statusCode: error.StatusCode);
        }
    }
}
