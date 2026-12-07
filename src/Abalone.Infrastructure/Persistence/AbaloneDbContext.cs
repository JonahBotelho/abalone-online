using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace Abalone.Infrastructure.Persistence;

public sealed class PlayerEntity : IdentityUser<Guid>;

internal sealed class GameEntity
{
    public Guid Id { get; set; }
    public Guid? BlackPlayerId { get; set; }
    public Guid? WhitePlayerId { get; set; }
    public DateTimeOffset? FinishedAtUtc { get; set; }
    public required string State { get; set; }
    public int MoveCount { get; set; }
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

    protected override void OnModelCreating(ModelBuilder model)
    {
        base.OnModelCreating(model);
        model.Entity<PlayerEntity>().ToTable("Players");

        var game = model.Entity<GameEntity>();
        game.ToTable("Games");
        game.Property(g => g.State).HasColumnType("jsonb");
        game.HasIndex(g => new { g.BlackPlayerId, g.FinishedAtUtc, g.Id });
        game.HasIndex(g => new { g.WhitePlayerId, g.FinishedAtUtc, g.Id });
        game.HasOne<PlayerEntity>().WithMany().HasForeignKey(g => g.BlackPlayerId).OnDelete(DeleteBehavior.Restrict);
        game.HasOne<PlayerEntity>().WithMany().HasForeignKey(g => g.WhitePlayerId).OnDelete(DeleteBehavior.Restrict);

        var move = model.Entity<GameMoveEntity>();
        move.ToTable("GameMoves");
        move.HasKey(m => new { m.GameId, m.Ply });
        move.HasOne<GameEntity>().WithMany().HasForeignKey(m => m.GameId);

        var room = model.Entity<OnlineRoomEntity>();
        room.ToTable("OnlineRooms");
        room.HasKey(r => r.Code);
        room.Property(r => r.Code).HasMaxLength(6);
        room.HasOne<GameEntity>().WithMany().HasForeignKey(r => r.GameId);
    }
}
