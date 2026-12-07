namespace Abalone.Application.Games;

public sealed class OnlineRoomOptions
{
    public TimeSpan DisconnectGracePeriod { get; init; } = TimeSpan.FromSeconds(60);
    public TimeSpan IdleRoomTtl { get; init; } = TimeSpan.FromMinutes(30);
    public TimeSpan ClockCheckpointInterval { get; init; } = TimeSpan.FromSeconds(5);
    public int MaxEventsPerRoom { get; init; } = 30;
}
