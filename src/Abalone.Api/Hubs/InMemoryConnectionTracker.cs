using Abalone.Application.Abstractions;

namespace Abalone.Api.Hubs;

public sealed class InMemoryConnectionTracker : IConnectionTracker
{
    private readonly object gate = new();
    private readonly Dictionary<Guid, PlayerConnections> players = new();
    private readonly Dictionary<string, Connection> connections = new(StringComparer.Ordinal);

    public void AddConnection(Guid playerId, string connectionId)
    {
        lock (gate)
        {
            if (connections.TryGetValue(connectionId, out var existing))
            {
                if (existing.PlayerId != playerId)
                    throw new InvalidOperationException("The connection is already associated with a different player.");
                return;
            }

            if (!players.TryGetValue(playerId, out var player))
            {
                player = new PlayerConnections();
                players.Add(playerId, player);
            }

            player.ConnectionIds.Add(connectionId);
            connections.Add(connectionId, new Connection(playerId));
        }
    }

    public bool RemoveConnection(string connectionId, out Guid playerId, out IReadOnlyCollection<string> roomCodes)
    {
        lock (gate)
        {
            if (!connections.Remove(connectionId, out var connection))
            {
                playerId = Guid.Empty;
                roomCodes = [];
                return false;
            }

            playerId = connection.PlayerId;
            var player = players[playerId];
            player.ConnectionIds.Remove(connectionId);

            // A room may have been joined by a tab that closed before the player's last tab.
            player.ClosedConnectionRooms.UnionWith(connection.RoomCodes);
            if (player.ConnectionIds.Count > 0)
            {
                roomCodes = connection.RoomCodes.ToArray();
                return false;
            }

            players.Remove(playerId);
            roomCodes = player.ClosedConnectionRooms.ToArray();
            return true;
        }
    }

    public void JoinRoom(string connectionId, string roomCode)
    {
        lock (gate)
        {
            if (connections.TryGetValue(connectionId, out var connection))
                connection.RoomCodes.Add(NormalizeRoomCode(roomCode));
        }
    }

    public void LeaveRoom(string connectionId, string roomCode)
    {
        lock (gate)
        {
            if (connections.TryGetValue(connectionId, out var connection))
                connection.RoomCodes.Remove(NormalizeRoomCode(roomCode));
        }
    }

    public bool IsPlayerConnected(Guid playerId)
    {
        lock (gate)
        {
            return players.ContainsKey(playerId);
        }
    }

    private static string NormalizeRoomCode(string roomCode) => roomCode.Trim().ToUpperInvariant();

    private sealed class PlayerConnections
    {
        public HashSet<string> ConnectionIds { get; } = new(StringComparer.Ordinal);
        public HashSet<string> ClosedConnectionRooms { get; } = new(StringComparer.Ordinal);
    }

    private sealed class Connection(Guid playerId)
    {
        public Guid PlayerId { get; } = playerId;
        public HashSet<string> RoomCodes { get; } = new(StringComparer.Ordinal);
    }
}
