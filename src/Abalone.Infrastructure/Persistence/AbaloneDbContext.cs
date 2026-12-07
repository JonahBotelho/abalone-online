using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using Abalone.Application.Games;

namespace Abalone.Infrastructure.Persistence;

public sealed class PlayerEntity : IdentityUser<Guid>
{
    public string? PublicUsername { get; set; }
    public string? NormalizedPublicUsername { get; set; }
    public int Rating { get; set; } = EloRating.Initial;
    public int RankedWins { get; set; }
    public int RankedDraws { get; set; }
    public int RankedLosses { get; set; }
}

internal sealed class GameEntity
{
    public Guid Id { get; set; }
    public Guid? BlackPlayerId { get; set; }
    public Guid? WhitePlayerId { get; set; }
    public DateTimeOffset? FinishedAtUtc { get; set; }
    public required string State { get; set; }
    public int MoveCount { get; set; }
    public string MatchMode { get; set; } = "private";
}

internal sealed class GameRatingEntity
{
    public Guid GameId { get; set; }
    public Guid PlayerId { get; set; }
    public int Before { get; set; }
    public int After { get; set; }
    public DateTimeOffset AtUtc { get; set; }
}

internal sealed class GameMoveEntity
{
    public Guid GameId { get; set; }
    public int Ply { get; set; }
    public required string Side { get; set; }
    public required string Notation { get; set; }
    public required string Kind { get; set; }
    public double DurationSeconds { get; set; }
}

internal sealed class OnlineRoomEntity
{
    public required string Code { get; set; }
    public Guid GameId { get; set; }
}

public sealed class AbaloneDbContext(DbContextOptions<AbaloneDbContext> options)
    : IdentityUserContext<PlayerEntity, Guid>(options)
{
    internal DbSet<GameEntity> Games => Set<GameEntity>();
    internal DbSet<GameMoveEntity> Moves => Set<GameMoveEntity>();
    internal DbSet<OnlineRoomEntity> Rooms => Set<OnlineRoomEntity>();
    internal DbSet<GameRatingEntity> GameRatings => Set<GameRatingEntity>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        base.OnModelCreating(model);
        var player = model.Entity<PlayerEntity>();
        player.ToTable("Players");
        player.Property(p => p.PublicUsername).HasMaxLength(24);
        player.Property(p => p.NormalizedPublicUsername).HasMaxLength(24);
        player.Property(p => p.Rating).HasDefaultValue(EloRating.Initial).HasSentinel(EloRating.Initial);
        player.HasIndex(p => p.NormalizedPublicUsername).IsUnique();

        var game = model.Entity<GameEntity>();
        game.ToTable("Games");
        game.Property(g => g.State).HasColumnType("jsonb");
        game.Property(g => g.MatchMode).HasMaxLength(8).HasDefaultValue("private");
        game.HasIndex(g => new { g.BlackPlayerId, g.FinishedAtUtc, g.Id });
        game.HasIndex(g => new { g.WhitePlayerId, g.FinishedAtUtc, g.Id });
        game.HasOne<PlayerEntity>().WithMany().HasForeignKey(g => g.BlackPlayerId).OnDelete(DeleteBehavior.Restrict);
        game.HasOne<PlayerEntity>().WithMany().HasForeignKey(g => g.WhitePlayerId).OnDelete(DeleteBehavior.Restrict);

        var move = model.Entity<GameMoveEntity>();
        move.ToTable("GameMoves");
        move.HasKey(m => new { m.GameId, m.Ply });
        move.HasOne<GameEntity>().WithMany().HasForeignKey(m => m.GameId);

        var rating = model.Entity<GameRatingEntity>();
        rating.ToTable("GameRatingHistory");
        rating.HasKey(r => new { r.GameId, r.PlayerId });
        rating.HasIndex(r => new { r.PlayerId, r.AtUtc });
        rating.HasOne<GameEntity>().WithMany().HasForeignKey(r => r.GameId);
        rating.HasOne<PlayerEntity>().WithMany().HasForeignKey(r => r.PlayerId).OnDelete(DeleteBehavior.Restrict);

        var room = model.Entity<OnlineRoomEntity>();
        room.ToTable("OnlineRooms");
        room.HasKey(r => r.Code);
        room.Property(r => r.Code).HasMaxLength(6);
        room.HasOne<GameEntity>().WithMany().HasForeignKey(r => r.GameId);
    }
}
