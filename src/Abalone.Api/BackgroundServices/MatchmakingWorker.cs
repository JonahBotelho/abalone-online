using Abalone.Application.Games;

namespace Abalone.Api.BackgroundServices;

public sealed class MatchmakingWorker(MatchmakingQueue queue, TimeProvider clock, ILogger<MatchmakingWorker> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(500), clock);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try { await queue.SweepAsync(stoppingToken); }
            catch (Exception ex) when (ex is not OperationCanceledException || !stoppingToken.IsCancellationRequested)
            {
                logger.LogError(ex, "An error occurred while pairing queued players.");
            }
        }
    }
}
