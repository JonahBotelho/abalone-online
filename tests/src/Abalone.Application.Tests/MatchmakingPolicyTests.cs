using Abalone.Application.Contracts;
using Abalone.Application.Games;

namespace Abalone.Application.Tests;

public sealed class MatchmakingPolicyTests
{
    private static readonly DateTimeOffset Start = DateTimeOffset.UnixEpoch;

    [Fact]
    public void UsesTheOldestTicketAndPrefersAnEligibleCloserRankedPlayer()
    {
        var oldest = Ticket(1200, Start);
        var unranked = Ticket(1200, Start, MatchMode.Unranked);
        var farther = Ticket(1290, Start.AddSeconds(1));
        var closer = Ticket(1250, Start.AddSeconds(2));
        Assert.Equal((oldest, closer), MatchmakingQueue.FindPair([oldest, unranked, farther, closer], Start.AddSeconds(4)));
    }

    [Fact]
    public void AnUncappedSearchUsesTheOlderTicketEvenWhenTheOpponentHasJustJoined()
    {
        var oldest = Ticket(1200, Start);
        var far = Ticket(2000, Start.AddSeconds(105));
        Assert.Null(MatchmakingQueue.FindPair([oldest, far], Start.AddSeconds(104)));
        Assert.Equal((oldest, far), MatchmakingQueue.FindPair([oldest, far], Start.AddSeconds(105)));
    }

    [Theory]
    [InlineData(1200, 1200, 1, 16)]
    [InlineData(1200, 1200, 0, -16)]
    [InlineData(1200, 1200, 0.5, 0)]
    [InlineData(1200, 1600, 1, 29)]
    public void EloUsesTheExpectedScoreAndKFactor(int rating, int opponent, double score, int change) =>
        Assert.Equal(change, EloRating.Change(rating, opponent, score));

    private static QueueTicket Ticket(int rating, DateTimeOffset time, MatchMode mode = MatchMode.Ranked) =>
        new(Guid.NewGuid(), "Player", rating, mode, time);
}
