using System.Text.Json;
using Abalone.Api.BackgroundServices;
using Abalone.Api.DevPassAndPlay;
using Abalone.Api.Endpoints;
using Abalone.Api.Hubs;
using Abalone.Application.Abstractions;
using Abalone.Application.Games;

Program.BuildApplication(args).Run();

public partial class Program
{
    public static WebApplication BuildApplication(string[] args)
    {
        var builder = WebApplication.CreateBuilder(args);
        builder.Services.AddSingleton(TimeProvider.System);
        builder.Services.AddSingleton<DevGameStore>();
        builder.Services.AddSingleton<OnlineRoomOptions>();
        builder.Services.AddSingleton<IConnectionTracker, InMemoryConnectionTracker>();
        builder.Services.AddSingleton<IGameNotifier, SignalRGameNotifier>();
        builder.Services.AddSingleton<OnlineRoomManager>();
        builder.Services.AddHostedService<TurnTimeoutWorker>();

        string[] allowedOrigins =
        [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            .. (builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [])
        ];
        builder.Services.AddCors(options => options.AddDefaultPolicy(policy => policy
            .WithOrigins(allowedOrigins)
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials()));
        builder.Services.ConfigureHttpJsonOptions(options =>
            options.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase);
        builder.Services.AddSignalR().AddJsonProtocol(options =>
            options.PayloadSerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase);
        builder.Services.Configure<RouteHandlerOptions>(options => options.ThrowOnBadRequest = false);

        var app = builder.Build();
        app.UseCors();
        app.MapDevGameEndpoints();
        app.MapRoomEndpoints();
        app.MapHub<GameHub>("/hubs/game");
        return app;
    }
}
