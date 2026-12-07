using System.ComponentModel.DataAnnotations;
using System.Threading.RateLimiting;
using Abalone.Api.Auth;
using Abalone.Application.Contracts;
using Abalone.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Identity;
using Npgsql;

namespace Abalone.Api.Endpoints;

public static class AuthEndpoints
{
    private const string AccountRateLimit = "AccountRequests";
    private sealed record Credentials(string Email, string Password);
    private sealed record Profile(Guid PlayerId, bool IsGuest, string? Email);
    private sealed record Session(Profile Player, string AccessToken);

    public static void AddAccountRateLimit(this IServiceCollection services) => services.AddRateLimiter(options =>
    {
        options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
        options.AddPolicy(AccountRateLimit, context => RateLimitPartition.GetFixedWindowLimiter(
            context.Connection.RemoteIpAddress?.ToString() ?? "local", _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 40, Window = TimeSpan.FromMinutes(1), QueueLimit = 0
            }));
    });

    public static void MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var auth = app.MapGroup("/api/auth");
        auth.MapPost("/session", OpenSessionAsync).RequireRateLimiting(AccountRateLimit);
        auth.MapPost("/register", RegisterAsync).RequireAuthorization().RequireRateLimiting(AccountRateLimit);
        auth.MapPost("/login", LoginAsync).RequireRateLimiting(AccountRateLimit);
        auth.MapPost("/logout", (Delegate)LogoutAsync).RequireAuthorization();
        app.MapGet("/api/me", GetProfileAsync).RequireAuthorization();
    }

    private static async Task<IResult> OpenSessionAsync(HttpContext http, UserManager<PlayerEntity> users,
        PlayerTokens tokens)
    {
        var player = await ReadBrowserPlayerAsync(http, users);
        if (player is null)
        {
            player = new PlayerEntity { Id = Guid.NewGuid() };
            player.UserName = $"guest-{player.Id:N}";
            var creation = await users.CreateAsync(player);
            if (!creation.Succeeded)
                return Results.Problem("A guest session could not be created.");
            await SetBrowserPlayerAsync(http, player);
        }
        return SessionResult(http, player, tokens);
    }

    private static async Task<IResult> RegisterAsync(Credentials input, HttpContext http,
        UserManager<PlayerEntity> users, PlayerTokens tokens)
    {
        if (!ValidCredentials(input, out var email))
            return Error(400, "invalid_credentials", "Enter a valid email and a password between 10 and 256 characters.");

        var player = await ReadBrowserPlayerAsync(http, users);
        if (player is null || player.Id != PlayerTokens.PlayerId(http.User) || player.PasswordHash is not null)
            return Error(409, "guest_required", "Open a guest session before creating an account.");

        foreach (var validator in users.PasswordValidators)
        {
            var password = await validator.ValidateAsync(users, player, input.Password);
            if (!password.Succeeded)
                return Error(400, "invalid_password", password.Errors.First().Description);
        }
        player.UserName = email;
        player.Email = email;
        player.PasswordHash = users.PasswordHasher.HashPassword(player, input.Password);
        player.SecurityStamp = Guid.NewGuid().ToString("N");
        try
        {
            var update = await users.UpdateAsync(player);
            if (!update.Succeeded)
                return Error(409, "registration_conflict", "This account could not be created. Try signing in or using another email.");
        }
        catch (Microsoft.EntityFrameworkCore.DbUpdateException ex) when (
            ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return Error(409, "registration_conflict", "This account could not be created. Try signing in or using another email.");
        }

        await SetBrowserPlayerAsync(http, player);
        return SessionResult(http, player, tokens);
    }

    private static async Task<IResult> LoginAsync(Credentials input, HttpContext http,
        UserManager<PlayerEntity> users, SignInManager<PlayerEntity> signIn, PlayerTokens tokens)
    {
        if (!ValidCredentials(input, out var email))
            return Error(401, "sign_in_failed", "Email or password is incorrect.");
        var player = await users.FindByNameAsync(email);
        if (player?.PasswordHash is null ||
            !(await signIn.CheckPasswordSignInAsync(player, input.Password, lockoutOnFailure: true)).Succeeded)
            return Error(401, "sign_in_failed", "Email or password is incorrect.");

        await SetBrowserPlayerAsync(http, player);
        return SessionResult(http, player, tokens);
    }

    private static async Task<IResult> LogoutAsync(HttpContext http)
    {
        await http.SignOutAsync(PlayerTokens.BrowserSession);
        return Results.NoContent();
    }

    private static async Task<IResult> GetProfileAsync(HttpContext http, UserManager<PlayerEntity> users)
    {
        var player = await users.FindByIdAsync(PlayerTokens.PlayerId(http.User).ToString());
        http.Response.Headers.CacheControl = "no-store";
        return player is null ? Results.NotFound() : Results.Ok(ToProfile(player));
    }

    private static async Task<PlayerEntity?> ReadBrowserPlayerAsync(HttpContext http, UserManager<PlayerEntity> users)
    {
        var browser = await http.AuthenticateAsync(PlayerTokens.BrowserSession);
        if (browser.Principal?.FindFirst("sub") is not { Value: var playerId } ||
            browser.Principal.FindFirst("stamp") is not { Value: var stamp })
            return null;
        var player = await users.FindByIdAsync(playerId);
        return player?.SecurityStamp == stamp ? player : null;
    }

    private static Task SetBrowserPlayerAsync(HttpContext http, PlayerEntity player) =>
        http.SignInAsync(PlayerTokens.BrowserSession, PlayerTokens.BrowserIdentity(player),
            new AuthenticationProperties { IsPersistent = true });

    private static IResult SessionResult(HttpContext http, PlayerEntity player, PlayerTokens tokens)
    {
        http.Response.Headers.CacheControl = "no-store";
        return Results.Ok(new Session(ToProfile(player), tokens.Issue(player.Id, player.PasswordHash is not null)));
    }

    private static Profile ToProfile(PlayerEntity player) => new(player.Id, player.PasswordHash is null, player.Email);

    private static bool ValidCredentials(Credentials input, out string email)
    {
        email = input.Email?.Trim() ?? "";
        return email.Length is > 0 and <= 254 && new EmailAddressAttribute().IsValid(email) &&
            input.Password is { Length: >= 10 and <= 256 };
    }

    private static IResult Error(int status, string code, string message) =>
        Results.Json(new ErrorResponse(code, message), statusCode: status);
}
