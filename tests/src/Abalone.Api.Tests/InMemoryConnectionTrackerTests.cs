using Abalone.Api.Hubs;

namespace Abalone.Api.Tests;

public sealed class InMemoryConnectionTrackerTests
{
    private readonly InMemoryConnectionTracker tracker = new();

    [Fact]
    public void OnlyClosingTheLastTabDisconnectsThePlayer()
    {
        var player = Guid.NewGuid();
        tracker.AddConnection(player, "first");
        tracker.AddConnection(player, "second");
        tracker.AddConnection(player, "second");

        Assert.False(tracker.RemoveConnection("first", out var firstPlayer, out var firstRooms));
        Assert.Equal(player, firstPlayer);
        Assert.Empty(firstRooms);
        Assert.True(tracker.IsPlayerConnected(player));

        Assert.False(tracker.RemoveConnection("first", out var unknownPlayer, out var unknownRooms));
        Assert.Equal(Guid.Empty, unknownPlayer);
        Assert.Empty(unknownRooms);

        Assert.True(tracker.RemoveConnection("second", out var lastPlayer, out var lastRooms));
        Assert.Equal(player, lastPlayer);
        Assert.Empty(lastRooms);
        Assert.False(tracker.IsPlayerConnected(player));
    }

    [Fact]
    public void LastTabReturnsNormalizedRoomsAcrossTabsAndHonorsLeave()
    {
        var player = Guid.NewGuid();
        var otherPlayer = Guid.NewGuid();
        tracker.AddConnection(player, "first");
        tracker.AddConnection(player, "second");
        tracker.AddConnection(otherPlayer, "other");
        tracker.JoinRoom("first", " first1 ");
        tracker.JoinRoom("first", " shared ");
        tracker.JoinRoom("second", "SHARED");
        tracker.JoinRoom("second", "second");
        tracker.JoinRoom("second", "left12");
        tracker.LeaveRoom("second", " LEFT12 ");
        tracker.JoinRoom("other", "other1");

        Assert.False(tracker.RemoveConnection("first", out _, out var firstRooms));
        Assert.Equal(new[] { "FIRST1", "SHARED" }, firstRooms.Order());

        Assert.True(tracker.RemoveConnection("second", out _, out var lastRooms));
        Assert.Equal(new[] { "FIRST1", "SECOND", "SHARED" }, lastRooms.Order());
        Assert.True(tracker.IsPlayerConnected(otherPlayer));
        Assert.True(tracker.RemoveConnection("other", out var removedPlayer, out var otherRooms));
        Assert.Equal(otherPlayer, removedPlayer);
        Assert.Equal("OTHER1", Assert.Single(otherRooms));

        tracker.AddConnection(player, "reconnected");
        Assert.True(tracker.RemoveConnection("reconnected", out _, out var reconnectedRooms));
        Assert.Empty(reconnectedRooms);
    }

    [Fact]
    public async Task ConcurrentTabClosuresSignalOneDisconnectWithAllRooms()
    {
        var player = Guid.NewGuid();
        var tabIds = Enumerable.Range(0, 16).Select(index => $"tab-{index}").ToArray();
        foreach (var id in tabIds)
        {
            tracker.AddConnection(player, id);
            tracker.JoinRoom(id, id);
        }

        var removals = await Task.WhenAll(tabIds.Select(id => Task.Run(() =>
        {
            var wasLast = tracker.RemoveConnection(id, out var removedPlayer, out var rooms);
            return (wasLast, removedPlayer, rooms);
        })));

        var last = Assert.Single(removals, removal => removal.wasLast);
        Assert.Equal(tabIds.Select(id => id.ToUpperInvariant()).Order(), last.rooms.Order());
        Assert.All(removals, removal => Assert.Equal(player, removal.removedPlayer));
        Assert.False(tracker.IsPlayerConnected(player));
    }
}
