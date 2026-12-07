using Abalone.Application.Contracts;
using Abalone.Application.Games;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Abalone.Api.Endpoints;

public static class RoomEndpoints
{
    public static void MapRoomEndpoints(this IEndpointRouteBuilder endpoints) =>
        endpoints.MapGet("/api/rooms/{roomCode}", GetRoomSummary);

    private static Results<Ok<RoomSummaryDto>, NotFound<ErrorResponse>> GetRoomSummary(
        string roomCode, OnlineRoomManager manager) =>
        manager.GetRoomSummary(roomCode) is { } room
            ? TypedResults.Ok(room)
            : TypedResults.NotFound(new ErrorResponse("room_not_found", "The room was not found."));
}
