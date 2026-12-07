using Abalone.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace Abalone.Api.BackgroundServices;

public sealed class DatabaseMigrationService(IDbContextFactory<AbaloneDbContext> database) : IHostedService
{
    public async Task StartAsync(CancellationToken cancellationToken)
    {
        await using var db = await database.CreateDbContextAsync(cancellationToken);
        await db.Database.MigrateAsync(cancellationToken);
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
