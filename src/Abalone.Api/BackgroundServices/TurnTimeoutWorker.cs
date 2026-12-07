using Abalone.Application.Games;

namespace Abalone.Api.BackgroundServices;

public sealed class TurnTimeoutWorker(
    OnlineRoomManager manager,
    TimeProvider timeProvider,
    ILogger<TurnTimeoutWorker> logger) : BackgroundService
{
    public override async Task StartAsync(CancellationToken cancellationToken)
    {
        await manager.RestoreRoomsAsync(cancellationToken);
        await base.StartAsync(cancellationToken);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(500), timeProvider);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await manager.SweepActiveRoomsAsync(stoppingToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !stoppingToken.IsCancellationRequested)
            {
                logger.LogError(ex, "An error occurred while sweeping online rooms.");
            }
        }
    }
}
