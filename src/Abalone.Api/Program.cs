using System.Text.Json;
using Abalone.Api.Auth;
using Abalone.Api.BackgroundServices;
using Abalone.Api.DevPassAndPlay;
using Abalone.Api.Endpoints;
using Abalone.Api.Hubs;
using Abalone.Application.Abstractions;
using Abalone.Application.Games;
using Abalone.Infrastructure.Persistence;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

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
        builder.Services.AddSingleton<SignalRGameNotifier>();
        builder.Services.AddSingleton<IGameNotifier>(services => services.GetRequiredService<SignalRGameNotifier>());
        PlayerTokens.Configure(builder);
        var connectionString = builder.Configuration.GetConnectionString("Abalone");
        if (!string.IsNullOrWhiteSpace(connectionString))
        {
            builder.Services.AddDbContextFactory<AbaloneDbContext>(options => options.UseNpgsql(connectionString));
            builder.Services.AddIdentityCore<PlayerEntity>(options =>
            {
                options.User.AllowedUserNameCharacters = string.Empty;
                options.Password.RequiredLength = 10;
                options.Password.RequireDigit = false;
                options.Password.RequireLowercase = false;
                options.Password.RequireUppercase = false;
                options.Password.RequireNonAlphanumeric = false;
            }).AddEntityFrameworkStores<AbaloneDbContext>().AddSignInManager();
            builder.Services.AddSingleton<IOnlineGameStore, PostgresGameStore>();
            builder.Services.AddSingleton<IRankedPlayerStore, RankedPlayerStore>();
            builder.Services.AddSingleton<IMatchmakingNotifier>(services => services.GetRequiredService<SignalRGameNotifier>());
            builder.Services.AddSingleton<MatchmakingQueue>();
            builder.Services.AddSingleton<MatchHistory>();
            builder.Services.AddHostedService<DatabaseMigrationService>();
        }
        else if (!builder.Environment.IsEnvironment("Testing"))
            throw new InvalidOperationException("Configure ConnectionStrings:Abalone to connect to PostgreSQL.");

        builder.Services.AddAccountRateLimit();
        builder.Services.AddSingleton<OnlineRoomManager>();
        builder.Services.AddHostedService<TurnTimeoutWorker>();
        if (!string.IsNullOrWhiteSpace(connectionString))
            builder.Services.AddHostedService<MatchmakingWorker>();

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
        app.UseAuthentication();
        app.UseAuthorization();
        app.UseRateLimiter();
        app.MapDevGameEndpoints();
        app.MapRoomEndpoints();
        if (!string.IsNullOrWhiteSpace(connectionString))
        {
            app.MapAuthEndpoints();
            app.MapHistoryEndpoints();
            app.MapRankingEndpoints();
        }
        app.MapHub<GameHub>("/hubs/game", options => options.CloseOnAuthenticationExpiration = true)
            .RequireAuthorization();
        return app;
    }
}
