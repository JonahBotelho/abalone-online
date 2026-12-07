using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Abalone.Infrastructure.Persistence;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.IdentityModel.Tokens;

namespace Abalone.Api.Auth;

public sealed class PlayerTokens(SymmetricSecurityKey key)
{
    public const string BrowserSession = "AbaloneSession";
    public const string AccountPolicy = "Account";
    private const string Issuer = "AbaloneOnline";
    private static readonly TimeSpan AccessLifetime = TimeSpan.FromMinutes(15);

    public string Issue(Guid playerId, bool registered)
    {
        var claims = new[]
        {
            new Claim(JwtRegisteredClaimNames.Sub, playerId.ToString()),
            new Claim("account", registered ? "true" : "false")
        };
        var token = new JwtSecurityToken(Issuer, Issuer, claims, expires: DateTime.UtcNow.Add(AccessLifetime),
            signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256));
        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    public static Guid PlayerId(ClaimsPrincipal principal) => Guid.Parse(principal.FindFirstValue("sub")!);

    public static void Configure(WebApplicationBuilder builder)
    {
        var configuredKey = builder.Configuration["Auth:SigningKey"];
        byte[] keyBytes;
        if (configuredKey is { Length: > 0 })
        {
            keyBytes = Encoding.UTF8.GetBytes(configuredKey);
            if (keyBytes.Length < 32)
                throw new InvalidOperationException("Auth:SigningKey must be at least 32 bytes.");
        }
        else if (builder.Environment.IsDevelopment() || builder.Environment.IsEnvironment("Testing"))
            keyBytes = RandomNumberGenerator.GetBytes(32);
        else
            throw new InvalidOperationException("Configure Auth:SigningKey for the server.");

        var key = new SymmetricSecurityKey(keyBytes);
        builder.Services.AddSingleton(new PlayerTokens(key));
        builder.Services.AddDataProtection().SetApplicationName(Issuer);
        builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
            .AddJwtBearer(options =>
            {
                options.MapInboundClaims = false;
                options.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidIssuer = Issuer, ValidAudience = Issuer, IssuerSigningKey = key,
                    ValidateIssuer = true, ValidateAudience = true, ValidateIssuerSigningKey = true,
                    ValidateLifetime = true, ClockSkew = TimeSpan.FromSeconds(10),
                    ValidAlgorithms = [SecurityAlgorithms.HmacSha256]
                };
                options.Events = new JwtBearerEvents
                {
                    OnMessageReceived = context =>
                    {
                        if (context.Request.Path == "/hubs/game" &&
                            context.Request.Query.TryGetValue("access_token", out var token))
                            context.Token = token;
                        return Task.CompletedTask;
                    },
                    OnTokenValidated = context =>
                    {
                        if (!Guid.TryParse(context.Principal?.FindFirstValue("sub"), out var id) || id == Guid.Empty)
                            context.Fail("Invalid player identity.");
                        return Task.CompletedTask;
                    }
                };
            })
            .AddCookie(BrowserSession, options =>
            {
                options.Cookie.Name = "abalone-session";
                options.Cookie.Path = "/api/auth";
                options.Cookie.SameSite = SameSiteMode.Strict;
                options.Cookie.HttpOnly = true;
                options.Cookie.SecurePolicy = builder.Environment.IsDevelopment() ||
                    builder.Environment.IsEnvironment("Testing") ? CookieSecurePolicy.SameAsRequest : CookieSecurePolicy.Always;
                options.ExpireTimeSpan = TimeSpan.FromDays(30);
                options.SlidingExpiration = true;
            });
        builder.Services.AddAuthorizationBuilder().AddPolicy(AccountPolicy,
            policy => policy.RequireAuthenticatedUser().RequireClaim("account", "true"));

        // SignalR sends a bearer token in the WebSocket query string in browsers.
        builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.Warning);
    }

    public static ClaimsPrincipal BrowserIdentity(PlayerEntity player) => new(
        new ClaimsIdentity([new Claim("sub", player.Id.ToString()), new Claim("stamp", player.SecurityStamp!)],
            BrowserSession));
}
